-- PoB2 bridge: loads a build and simulates items on it.

local json = require("dkjson")
local M = {}

local STATE = {
	loaded = false,
	healthy = true,
	build_path = nil,
	-- mtime:size:sha of the last parsed bytes; the build is reused only for this exact revision.
	revision = nil,
	context = "MAP",
	active_loadout = nil,
	active_item_set_id = nil,
	-- Skill the player picked for this loaded build: { wanted, id }, id nil when it is not in use.
	choice = nil,
	-- Transaction with a deferred restore; M.dispatch drains it before any other request.
	pending = nil,
}

local METRIC_FIELDS = {
	"CombinedDPS", "FullDPS", "TotalDPS", "TotalDot", "FullDotDPS", "AverageDamage", "Speed", "HitSpeed",
	"CritChance", "CritMultiplier", "ProjectileCount", "ProjectileSpeedMod", "Duration",
	"Life", "LifeUnreserved", "EnergyShield", "Mana", "ManaUnreserved", "Spirit", "SpiritUnreserved",
	"TotalEHP", "PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken",
	"LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"FireResist", "ColdResist", "LightningResist", "ChaosResist",
	"FireResistOverCap", "ColdResistOverCap", "LightningResistOverCap", "ChaosResistOverCap",
	"FireResistTotal", "ColdResistTotal", "LightningResistTotal", "ChaosResistTotal",
	"MissingFireResist", "MissingColdResist", "MissingLightningResist", "MissingChaosResist",
	"Armour", "Evasion", "BlockChance",
	"ManaCost", "ManaPerSecondCost", "ManaRegenRecovery",
	"LifeCost", "LifePerSecondCost", "LifeRegenRecovery", "EnergyShieldRegenRecovery",
	"MovementSpeedMod",
	"Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
	-- Per-use cost and leech, so resource pressure comes from PoB's own accounting.
	"ManaCost", "ManaLeechGainRate", "ESPerSecondCost",
}

local ACTOR_OUTPUT_FIELDS = {
	"CombinedDPS", "TotalDPS", "FullDPS", "TotalDot", "TotalDotDPS", "FullDotDPS", "AverageDamage",
	"AverageHit", "Speed", "HitSpeed", "WithDotDPS", "WithBleedDPS", "WithIgniteDPS", "WithPoisonDPS",
	"PoisonDPS", "IgniteDPS", "BleedDPS", "DecayDPS", "CullingDPS",
}

-- Missing PoB outputs stay absent, not 0. The Poison* names are only written by older PoB2 runtimes.
local PLAYER_AILMENT_FIELDS = {
	"IgniteDPS", "PoisonDPS", "BleedDPS", "TotalDotDPS",
	"WithIgniteDPS", "WithPoisonDPS", "WithBleedDPS", "WithDotDPS",
	"IgniteChancePerHit", "IgniteDamage", "IgniteDuration", "TotalIgniteDPS",
	"PoisonChance", "PoisonDamage", "PoisonDuration", "TotalPoisonDPS",
	"BleedChance", "BleedDamage", "BleedDuration", "TotalBleedDPS",
	"PoisonStacks", "MaxPoisonStacks", "PoisonApplicationRate",
	"PoisonChancePerHit", "BleedChancePerHit",
	"PoisonStacksMax", "IgniteStacksMax", "BleedStacksMax",
	"PoisonStackPotential", "IgniteStackPotential", "BleedStackPotential",
	"PoisonMagnitudeEffect", "IgniteMagnitudeEffect", "BleedMagnitudeEffect",
	"PoisonRollAverage", "IgniteRollAverage", "BleedRollAverage",
	"PoisonEffMult", "IgniteEffMult", "BleedEffMult",
	"CausticGroundDPS", "BurningGroundDPS", "ImpaleDPS", "MirageDPS",
	"CullMultiplier", "ReservationDpsMultiplier",
}

local MODE_OUTPUT_FIELDS = { "ChannelTime", "Time" }

local EFFECT_INVARIANT_FIELDS = {
	"SkillTriggerRate", "TriggerRateCap", "Speed", "HitSpeed", "ProjectileCount",
	"Duration", "DurationSecondary", "DurationTertiary", "Cooldown",
	"ActiveMinionLimit", "ActiveTotemLimit", "ActiveBrandLimit", "ActiveTrapLimit",
	"ActiveMineLimit", "TotemsSummoned", "GroupCount",
}

-- The preset enemy is the endgame one. A character below it meets enemies of its own level (PoB's default), or
-- level-82 armour would eat nearly all the physical damage of a campaign build.
local CONTEXTS = {
	MAP = {
		boss = "None",
		level = 82,
		resists = { enemyFireResist = 40, enemyColdResist = 40, enemyLightningResist = 40, enemyChaosResist = 20 },
	},
	BOSS = {
		boss = "Boss",
		level = 84,
		resists = { enemyFireResist = 50, enemyColdResist = 50, enemyLightningResist = 50, enemyChaosResist = 30 },
	},
}

local CONTEXT_INPUTS = {
	"enemyIsBoss", "enemyLevel", "enemyFireResist", "enemyColdResist", "enemyLightningResist", "enemyChaosResist",
	"resistancePenalty",
}

-- Area level of the first waystone tier.
local ENDGAME_LEVEL = 65

-- { last character level, penalty }: none in Act 1, -10% for each later act, with the acts at PoB's own levels
-- (Build.lua "acts"). PoB always defaults to the endgame -60%.
local RESIST_PENALTY = { { 15, 0 }, { 32, -10 }, { 45, -20 }, { 53, -30 }, { 60, -40 }, { 64, -50 } }
local ENDGAME_RESIST_PENALTY = -60

local function resist_penalty(level)
	for _, step in ipairs(RESIST_PENALTY) do
		if level > 0 and level <= step[1] then return step[2] end
	end
	return ENDGAME_RESIST_PENALTY
end

-- An absent key leaves the input unset, and PoB's own default applies.
local function context_inputs(preset, level, own_penalty)
	local out = { enemyIsBoss = preset.boss, resistancePenalty = own_penalty or resist_penalty(level) }
	if level >= preset.level then out.enemyLevel = preset.level end
	if level >= ENDGAME_LEVEL then
		for key, value in pairs(preset.resists) do out[key] = value end
	end
	return out
end

local function num(v)
	return type(v) == "number" and v or 0
end

local function read_file(path)
	local f, err = io.open(path, "r")
	if not f then
		error({ code = "BUILD_NOT_FOUND", message = "cannot open " .. tostring(path), details = { path = path, err = err } })
	end
	local s = f:read("*a")
	f:close()
	return s
end

-- Penalty the player chose in PoB, per config set. PoB fills every input with its default, so only a different value counts.
local function remember_penalties()
	local tab = build.configTab
	local default = (tab.defaultState or {}).resistancePenalty or ENDGAME_RESIST_PENALTY
	STATE.own_penalty = {}
	local function keep(id, input)
		local value = input and input.resistancePenalty
		if value ~= nil and value ~= default then STATE.own_penalty[id] = value end
	end
	for id, set in pairs(tab.configSets or {}) do keep(id, set.input) end
	keep(tab.activeConfigSetId or 1, tab.input)
end

local function set_context_inputs()
	local tab = build.configTab
	local level = tonumber(build.characterLevel) or 0
	local own = (STATE.own_penalty or {})[tab.activeConfigSetId or 1]
	local inputs = context_inputs(CONTEXTS[STATE.context] or CONTEXTS.MAP, level, own)
	for _, key in ipairs(CONTEXT_INPUTS) do
		tab.input[key] = inputs[key]
	end
	STATE.context_level = build.characterLevel
	tab:BuildModList()
end

local function apply_context()
	set_context_inputs()
	build.buildFlag = true
	runCallback("OnFrame")
end

-- A PoB frame may change the auto character level without setting buildFlag; recalc until stable.
local SETTLE_MAX_FRAMES = 4

-- Opt-in stage timing (params.perf), off by default.
local PERF = { on = false, marks = nil, frames = 0 }

local function perf_begin()
	PERF.marks = {}
	PERF.frames = 0
	PERF.frame_ms = nil
	PERF.frame_why = nil
	PERF.native_calls = nil
end

local function perf_now()
	return os.clock() * 1000
end

local function perf_add(name, started)
	if not PERF.on or not PERF.marks then return end
	PERF.marks[name] = (PERF.marks[name] or 0) + (perf_now() - started)
end

-- PoB catches a calculation error, shows it in a pop-up and keeps the numbers of the previous build or item set.
local function take_pob_error()
	local message = __mainObject__.promptMsg
	__mainObject__.promptMsg = nil
	return message
end

local function settle_frames()
	for _ = 1, SETTLE_MAX_FRAMES do
		local level = build.characterLevel
		-- PoB's automatic level can cross a step of the context.
		if STATE.context_level ~= nil and level ~= STATE.context_level then set_context_inputs() end
		build.buildFlag = true
		local t_frame = PERF.on and perf_now() or 0
		if PERF.on then PERF.frames = PERF.frames + 1 end
		runCallback("OnFrame")
		if PERF.on then
			PERF.frame_ms = PERF.frame_ms or {}
			PERF.frame_ms[#PERF.frame_ms + 1] = perf_now() - t_frame
			PERF.frame_why = PERF.frame_why or {}
			PERF.frame_why[#PERF.frame_why + 1] =
				(build.characterLevel ~= level and "level_changed") or (build.buildFlag and "build_flag_set") or "settled"
		end
		if build.characterLevel == level and not build.buildFlag then
			return
		end
	end
end

local function recalc()
	take_pob_error()
	settle_frames()
	local message = take_pob_error()
	if message then
		STATE.healthy = false
		error({ code = "CALC_FAILED", message = "PoB2 could not calculate this build: " .. tostring(message) })
	end
end

local function slot_names()
	local names = {}
	for name in pairs(build.itemsTab.slots) do
		names[#names + 1] = name
	end
	table.sort(names)
	return names
end

-- PoB2 0.27 keeps the set number in weaponSet and calculates with the set the main skill uses; older ones have a flag.
local function current_weapon_set()
	local set = build.itemsTab.activeItemSet
	local skills = build.skillsTab
	if set.weaponSet and skills and skills.GetSocketGroupWeaponSet then
		return skills:GetSocketGroupWeaponSet(skills.socketGroupList[build.mainSocketGroup])
	end
	return set.weaponSet or (set.useSecondWeaponSet and 2 or 1)
end

-- Kept from the load on: an item under test may change the skill groups, and the restore has to find the same slot.
local function weapon_set_number()
	STATE.weapon_set = STATE.weapon_set or current_weapon_set()
	return STATE.weapon_set
end
gde_weapon_set = weapon_set_number

local WEAPON_SET_SUFFIX = { "", " Swap", " Set 3" }

-- PoB keeps physical weapon slots per set; map logical Weapon 1/2 to the one in use, as CalcSetup.lua does.
local function active_weapon_slot(slot_name)
	if slot_name == "Weapon 1" or slot_name == "Weapon 2" then
		return slot_name .. WEAPON_SET_SUFFIX[weapon_set_number()]
	end
	return slot_name
end
gde_active_weapon_slot = active_weapon_slot

local function slot_item_raw(slot_name)
	local slot = build.itemsTab.slots[active_weapon_slot(slot_name)]
	if not slot then return nil end
	local item = slot.selItemId and build.itemsTab.items[slot.selItemId]
	return item and item.raw or nil
end

local PHYSICAL_WEAPON_SLOTS = {
	["Weapon 1"] = 1, ["Weapon 2"] = 1,
	["Weapon 1 Swap"] = 2, ["Weapon 2 Swap"] = 2,
	["Weapon 1 Set 3"] = 3, ["Weapon 2 Set 3"] = 3,
}

local function weapon_set_context()
	return {
		weapon_set = weapon_set_number(),
		use_second_weapon_set = weapon_set_number() == 2,
		active_item_set_id = build.itemsTab.activeItemSetId,
		active_skill_set_id = build.skillsTab and build.skillsTab.activeSkillSetId or nil,
	}
end

-- Mirrors PoB's weapon swap buttons minus AddUndoState (UI history only).
local function apply_weapon_set(target)
	local want_second = (target == 2)
	local it = build.itemsTab
	if weapon_set_number() == target then
		return false
	end
	if it.activeItemSet.weaponSet then
		it.activeItemSet.weaponSet = target
	else
		it.activeItemSet.useSecondWeaponSet = want_second
	end
	STATE.weapon_set = target
	build.buildFlag = true
	local main = build.skillsTab.socketGroupList[build.mainSocketGroup]
	if main and main.slot and it.slots[main.slot] and it.slots[main.slot].weaponSet
		and it.slots[main.slot].weaponSet ~= target then
		for index, grp in ipairs(build.skillsTab.socketGroupList) do
			if grp.slot and it.slots[grp.slot] and it.slots[grp.slot].weaponSet == target then
				build.mainSocketGroup = index
				break
			end
		end
	end
	return true
end

-- Physical slot access bypassing active_weapon_slot; only for explicit weapon-set contexts.
local function slot_item_raw_physical(physical_slot)
	local slot = build.itemsTab.slots[physical_slot]
	if not slot then return nil end
	local item = slot.selItemId and build.itemsTab.items[slot.selItemId]
	return item and item.raw or nil
end

local function set_item_physical(physical_slot, raw, item_cache)
	if PHYSICAL_WEAPON_SLOTS[physical_slot] == nil and build.itemsTab.slots[physical_slot] == nil then
		error({ code = "SLOT_INVALID", message = "unknown slot: " .. tostring(physical_slot), details = { slot = physical_slot } })
	end
	local it = build.itemsTab
	local slot = it.slots[physical_slot]
	if not slot then
		error({ code = "SLOT_INVALID", message = "unknown slot: " .. tostring(physical_slot), details = { slot = physical_slot } })
	end
	if not raw then
		slot:SetSelItemId(0)
		it:PopulateSlots()
		build.buildFlag = true
		return nil
	end
	local cached_id = item_cache and item_cache[raw]
	if cached_id and it.items[cached_id] then
		local ok, err = pcall(function()
			slot:SetSelItemId(cached_id)
			it:PopulateSlots()
		end)
		if not ok then
			error({ code = "ITEM_INCOMPATIBLE", message = tostring(err), details = { slot = physical_slot } })
		end
		build.buildFlag = true
		return cached_id, true
	end
	local item = new("Item")
	local ok, err = pcall(function() item:ParseRaw(raw) end)
	if not ok then
		error({ code = "ITEM_PARSE_FAILED", message = tostring(err), details = { slot = physical_slot } })
	end
	if not item.base then
		error({ code = "ITEM_PARSE_FAILED", message = "item has no recognised base type", details = { slot = physical_slot } })
	end
	it:AddItem(item, true)
	ok, err = pcall(function()
		slot:SetSelItemId(item.id)
		it:PopulateSlots()
	end)
	if not ok then
		it.items[item.id] = nil
		for index, id in ipairs(it.itemOrderList) do
			if id == item.id then
				table.remove(it.itemOrderList, index)
				break
			end
		end
		error({ code = "ITEM_INCOMPATIBLE", message = tostring(err), details = { slot = physical_slot } })
	end
	build.buildFlag = true
	if item_cache then
		item_cache[raw] = item.id
	end
	return item.id, false
end

local EVALUABLE_SLOTS = {
	["Helmet"] = true,
	["Body Armour"] = true,
	["Gloves"] = true,
	["Boots"] = true,
	["Belt"] = true,
	["Amulet"] = true,
	["Ring 1"] = true,
	["Ring 2"] = true,
	["Ring 3"] = true,
	["Weapon 1"] = true,
	["Weapon 2"] = true,
}

local function is_evaluable_slot(slot_name)
	if not EVALUABLE_SLOTS[slot_name] then return false end
	-- PoB accepts a third ring in every build, but only counts it for a character that has the slot.
	return slot_name ~= "Ring 3" or build.itemsTab.slots[slot_name].shown() == true
end

-- Jewel sockets are dynamic per-build slots named "Jewel <nodeId>" or "<slot> Jewel Socket <n>".
local function is_jewel_socket_slot_name(slot_name)
	return slot_name:match("^Jewel %d+$") ~= nil
end

-- A socket holding an Intuitive-Leap-like jewel can't be swapped and restored: SetSelItemId doesn't reallocate
-- the passives it made reachable. The item's jewelData flag is the signal, not node.depends.
local function jewel_socket_is_connectivity_risky(slot)
	local it = build.itemsTab
	if not slot.selItemId or slot.selItemId <= 0 then
		return false
	end
	local item = it.items[slot.selItemId]
	if item == nil or item.jewelData == nil then
		return false
	end
	-- alternateClassStart jewels don't restore exactly either (small Life drift), so they are excluded too.
	return item.jewelData.intuitiveLeapLike == true or item.jewelData.alternateClassStart ~= nil
end

local function allocated_jewel_socket_slots(include_risky)
	local it = build.itemsTab
	-- slot.inactive is only computed by UpdateSockets, which headless PoB doesn't reliably call; call it first.
	it:UpdateSockets()
	local names = {}
	local excluded_risky = 0
	for name, slot in pairs(it.slots) do
		if is_jewel_socket_slot_name(name) and not slot.inactive then
			if include_risky or not jewel_socket_is_connectivity_risky(slot) then
				names[#names + 1] = name
			else
				excluded_risky = excluded_risky + 1
			end
		end
	end
	table.sort(names, function(a, b)
		return tonumber(a:match("%d+")) < tonumber(b:match("%d+"))
	end)
	return names, excluded_risky
end

-- weapon_layout is always SUPPORTED for jewels; it is not a jewel signal.
local function resolve_compatible_jewel_sockets_for_item(item)
	local it = build.itemsTab
	local slots = {}
	local allocated, excluded_risky = allocated_jewel_socket_slots()
	for _, slot_name in ipairs(allocated) do
		if it:IsItemValidForSlot(item, slot_name) then
			slots[#slots + 1] = slot_name
		end
	end
	return {
		compatible_slots = slots,
		weapon_layout = "SUPPORTED",
		weapon_layout_reason = nil,
		allocated_jewel_socket_count = #allocated + excluded_risky,
		excluded_connectivity_risky_socket_count = excluded_risky,
	}
end

local function item_requirements(item)
	local req = item and item.requirements or {}
	return { level_req = req.level, req_str = req.strMod, req_dex = req.dexMod, req_int = req.intMod }
end
gde_item_requirements = item_requirements

local function item_summary(item)
	if not item or not item.base then
		return nil
	end
	local tags = {}
	if item.base.tags then
		for tag, enabled in pairs(item.base.tags) do
			if enabled then
				tags[#tags + 1] = tag
			end
		end
		table.sort(tags)
	end
	local req = item_requirements(item)
	return {
		name = item.name,
		base_name = item.baseName,
		rarity = item.rarity,
		type = item.type,
		sub_type = item.base.subType,
		identified = item.name ~= "Unidentified item",
		corrupted = item.corrupted or false,
		quality = item.quality,
		ilvl = item.itemLevel,
		level_req = req.level_req,
		req_str = req.req_str,
		req_dex = req.req_dex,
		req_int = req.req_int,
		primary_slot = item:GetPrimarySlot(),
		tags = tags,
		weapon = item.base.weapon and true or false,
		one_hand = item.base.tags and item.base.tags.onehand or false,
		two_hand = item.base.tags and item.base.tags.twohand or false,
	}
end

local function parse_item_object(item_raw)
	local item = new("Item")
	local ok, err = pcall(function() item:ParseRaw(item_raw) end)
	if not ok then
		error({ code = "ITEM_PARSE_FAILED", message = tostring(err) })
	end
	if not item.base then
		error({ code = "ITEM_UNSUPPORTED", message = "item base type could not be resolved", details = { base_name = item.baseName } })
	end
	return item
end

-- The game allows one sceptre, in either hand; PoB accepts a second one. A build already saved with two keeps both slots.
local function would_add_second_sceptre(item, slot_name)
	if item.type ~= "Sceptre" then return false end
	local function holds_sceptre(name)
		local slot = build.itemsTab.slots[active_weapon_slot(name)]
		local held = slot and slot.selItemId and build.itemsTab.items[slot.selItemId]
		return held ~= nil and held.type == "Sceptre"
	end
	return holds_sceptre(slot_name == "Weapon 1" and "Weapon 2" or "Weapon 1") and not holds_sceptre(slot_name)
end

local function resolve_compatible_slots_for_item(item)
	if not STATE.loaded then
		error({ code = "NO_BUILD_LOADED", message = "load_build must be called first" })
	end
	if item.type == "Jewel" then
		return resolve_compatible_jewel_sockets_for_item(item)
	end
	local slots = {}
	local weapon_slots = {}
	for _, slot_name in ipairs(slot_names()) do
		if is_evaluable_slot(slot_name) then
			-- Validate against the physical slot PoB uses, or an offhand would be checked against the inactive set.
			local valid = build.itemsTab:IsItemValidForSlot(item, active_weapon_slot(slot_name))
			if valid and (slot_name == "Weapon 1" or slot_name == "Weapon 2") then
				valid = not would_add_second_sceptre(item, slot_name)
			end
			if valid then
				slots[#slots + 1] = slot_name
				if slot_name == "Weapon 1" or slot_name == "Weapon 2" then
					weapon_slots[#weapon_slots + 1] = slot_name
				end
			end
		end
	end
	local layout = "SUPPORTED"
	local layout_reason = nil
	if #weapon_slots > 1 then
		layout = "AMBIGUOUS_WEAPON_LAYOUT"
		layout_reason = "item is valid in multiple weapon slots; all will be evaluated"
	elseif item.base.tags and item.base.tags.twohand and #weapon_slots == 0 then
		layout = "UNSUPPORTED_EQUIPMENT_LAYOUT"
		layout_reason = "two-hand weapon is not compatible with the current weapon layout"
	elseif (item.type == "Focus" or item.type == "Quiver" or (item.base.tags and item.base.tags.shield)) and #weapon_slots == 0 then
		layout = "UNSUPPORTED_EQUIPMENT_LAYOUT"
		layout_reason = "off-hand item is not compatible with the current weapon layout"
	end
	return {
		compatible_slots = slots,
		weapon_layout = layout,
		weapon_layout_reason = layout_reason,
	}
end

local function slot_item_summary(slot_name)
	local physical_slot = active_weapon_slot(slot_name)
	local slot = build.itemsTab.slots[physical_slot]
	if not slot then return nil end
	local item = slot.selItemId and build.itemsTab.items[slot.selItemId]
	if not item then
		return { slot = slot_name, physical_slot = physical_slot, equipped = false }
	end
	local req = item_requirements(item)
	return {
		slot = slot_name,
		physical_slot = physical_slot,
		equipped = true,
		level_req = req.level_req,
		req_str = req.req_str,
		req_dex = req.req_dex,
		req_int = req.req_int,
		item_id = item.id,
		base_name = item.baseName,
		name = item.name,
		rarity = item.rarity,
		type = item.type,
		sub_type = item.base and item.base.subType or nil,
		raw = item.raw,
	}
end

local function collect_actor_output(out)
	if type(out) ~= "table" then return nil end
	local row = {}
	local present = false
	for _, k in ipairs(ACTOR_OUTPUT_FIELDS) do
		if type(out[k]) == "number" then
			row[k] = out[k]
			present = true
		end
	end
	return present and row or nil
end

-- Defined with the effect helpers below; forward-declared for collect_metrics.
local group_totem_limit

-- PoB keeps the quest rewards on the newest tree; a pasted character, or one on an older tree, usually comes without them.
-- Returns the Spirit they give when the build has none of them, 0 otherwise.
local QUEST_REWARDS_MIN_LEVEL = 16
local quest_spirit_total
local function quest_spirit_missing()
	local tree = main.tree and main.tree[latestTreeVersion]
	if not build.spec or not tree or not tree.nodes or (build.characterLevel or 0) < QUEST_REWARDS_MIN_LEVEL then return 0 end
	if not quest_spirit_total then
		quest_spirit_total = 0
		for _, node in pairs(tree.nodes) do
			if node.isQuestReward then
				for _, line in ipairs(node.sd or node.stats or {}) do
					quest_spirit_total = quest_spirit_total + (tonumber(tostring(line):match("^%+(%d+) to Spirit$")) or 0)
				end
			end
		end
	end
	for _, node in pairs(build.spec.allocNodes or {}) do
		if node.isQuestReward then return 0 end
	end
	local config = build.configTab
	local set = config and config.configSets and config.configSets[config.activeConfigSetId]
	for _, block in ipairs(set and set.customModsList or {}) do
		if block.enabled ~= false and tostring(block.text or ""):lower():find("%d+ to spirit") then return 0 end
	end
	return quest_spirit_total
end
gde_quest_spirit_missing = quest_spirit_missing

local function collect_metrics()
	local out = build.calcsTab.mainOutput or {}
	local raw = {}
	for _, k in ipairs(METRIC_FIELDS) do
		-- Absence is not a measured zero.
		if type(out[k]) == "number" then raw[k] = out[k] end
	end
	for _, k in ipairs(PLAYER_AILMENT_FIELDS) do
		if type(out[k]) == "number" then raw[k] = out[k] end
	end
	for _, k in ipairs(MODE_OUTPUT_FIELDS) do
		if type(out[k]) == "number" then raw[k] = out[k] end
	end
	if type(build.characterLevel) == "number" then raw.CharacterLevel = build.characterLevel end
	raw.QuestSpiritMissing = quest_spirit_missing()
	local minion = collect_actor_output(out.Minion)
	if minion then
		for k, value in pairs(minion) do
			raw["Minion." .. k] = value
		end
	end
	-- Totem DPS is per totem; the totem limit is exposed so items that change it are detected.
	local totem_limit = group_totem_limit and group_totem_limit() or nil
	if totem_limit then raw.GroupTotemLimit = totem_limit end
	-- Effective cap = clamped resist + missing-to-cap. Overcap does not raise the cap.
	for _, elem in ipairs({"Fire", "Cold", "Lightning", "Chaos"}) do
		local resist = out[elem .. "Resist"]
		local missing = out["Missing" .. elem .. "Resist"]
		if type(resist) == "number" and type(missing) == "number" then
			raw[elem .. "ResistMax"] = resist + missing
		end
	end
	return raw
end

local function sorted_keys(t)
	local ids = {}
	for id in pairs(t or {}) do
		ids[#ids + 1] = id
	end
	table.sort(ids)
	return ids
end

local function tree_node_ids()
	return sorted_keys(build.spec.allocNodes)
end

local function active_tree_set()
	local tab = build.treeTab
	if not tab then
		return { index = 1, title = "Default", tree_version = nil, alloc_mode = 0 }
	end
	local index = tab.activeSpec or 1
	local spec = tab.specList and tab.specList[index] or build.spec
	return {
		index = index,
		title = spec and (spec.title or "Default") or "Default",
		tree_version = spec and spec.treeVersion or nil,
		alloc_mode = (build.spec and build.spec.allocMode) or 0,
	}
end

local function jewel_fingerprint()
	local out = {}
	for _, nid in ipairs(sorted_keys(build.spec.jewels or {})) do
		out[#out + 1] = { node_id = nid, item_id = build.spec.jewels[nid] }
	end
	return out
end

local function mastery_fingerprint()
	local out = {}
	for _, nid in ipairs(sorted_keys(build.spec.masterySelections or {})) do
		out[#out + 1] = { node_id = nid, effect = build.spec.masterySelections[nid] }
	end
	return out
end

local function override_fingerprint()
	return sorted_keys(build.spec.hashOverrides or {})
end

local function weapon_set_fingerprint()
	local out = {}
	for _, nid in ipairs(tree_node_ids()) do
		local node = build.spec.nodes[nid]
		local mode = node and (node.allocMode or 0) or 0
		if mode ~= 0 then
			out[#out + 1] = { node_id = nid, alloc_mode = mode }
		end
	end
	return out
end

local PRODUCT_TYPES = {
	Normal = "SMALL",
	Notable = "NOTABLE",
	Keystone = "KEYSTONE",
	Socket = "SOCKET",
	ClassStart = "CLASS_START",
	AscendClassStart = "ASCEND_START",
	Mastery = "MASTERY",
	OnlyImage = "OTHER",
}

local function classify_node(node)
	local ntype = node.type or "Normal"
	local product = PRODUCT_TYPES[ntype] or "OTHER"
	local support = "SUPPORTED"
	local reason = nil
	if ntype == "Socket" or ntype == "Mastery" or ntype == "ClassStart" or ntype == "AscendClassStart" or ntype == "OnlyImage" or node.containJewelSocket or node.isJewelSocket then
		support = "UNSUPPORTED_SPECIAL_NODE"
		reason = ntype
	elseif node.isMultipleChoice or node.isMultipleChoiceOption then
		support = "UNSUPPORTED_SPECIAL_NODE"
		reason = "multiple_choice"
	elseif node.expansionJewel then
		support = "UNSUPPORTED_SPECIAL_NODE"
		reason = "expansion_jewel"
	end
	return product, support, reason
end

local function neighbor_ids(node)
	local ids = {}
	local seen = {}
	if node.linkedId then
		for _, oid in ipairs(node.linkedId) do
			if build.spec.nodes[oid] and not seen[oid] then
				seen[oid] = true
				ids[#ids + 1] = oid
			end
		end
	end
	for _, other in ipairs(node.linked or {}) do
		local oid = other.id
		if oid and build.spec.nodes[oid] and not seen[oid] then
			seen[oid] = true
			ids[#ids + 1] = oid
		end
	end
	table.sort(ids)
	return ids
end

local function node_payload(id, node)
	local product, support, reason = classify_node(node)
	local path_dist = node.pathDist
	if type(path_dist) ~= "number" or path_dist >= 1000 then
		path_dist = nil
	end
	local x, y = node.x, node.y
	if type(x) ~= "number" then x = nil end
	if type(y) ~= "number" then y = nil end
	local constraints = nil
	if node.unlockConstraint and node.unlockConstraint.nodes then
		constraints = {}
		for _, cid in ipairs(node.unlockConstraint.nodes) do
			constraints[#constraints + 1] = cid
		end
	end
	return {
		id = id,
		name = node.dn or node.name or "",
		type = product,
		pob_type = node.type or "Normal",
		x = x,
		y = y,
		allocated = node.alloc and true or false,
		alloc_mode = node.allocMode or 0,
		ascendancy = node.ascendancyName or nil,
		is_attribute = node.isAttribute and true or false,
		is_free = node.isFreeAllocate and true or false,
		support = support,
		support_reason = reason,
		neighbors = neighbor_ids(node),
		path_dist = path_dist,
		unlock_constraint = constraints,
	}
end

local function collect_tree_snapshot()
	local spec = build.spec
	local nodes = {}
	local edges = {}
	local edge_seen = {}
	local type_counts = {}
	local support_counts = {}
	local allocated = 0
	for _, id in ipairs(sorted_keys(spec.nodes)) do
		local node = spec.nodes[id]
		if node and node.type ~= "OnlyImage" then
			local payload = node_payload(id, node)
			nodes[#nodes + 1] = payload
			type_counts[payload.type] = (type_counts[payload.type] or 0) + 1
			support_counts[payload.support] = (support_counts[payload.support] or 0) + 1
			if payload.allocated then
				allocated = allocated + 1
			end
			for _, oid in ipairs(payload.neighbors) do
				local a, b = id, oid
				if a > b then a, b = b, a end
				local key = tostring(a) .. ":" .. tostring(b)
				if not edge_seen[key] then
					edge_seen[key] = true
					edges[#edges + 1] = { a, b }
				end
			end
		end
	end
	local subgraph_count = 0
	for _ in pairs(spec.subGraphs or {}) do
		subgraph_count = subgraph_count + 1
	end
	local class_name, ascend_name
	if spec.tree and spec.curClassId and spec.tree.classes[spec.curClassId] then
		class_name = spec.tree.classes[spec.curClassId].name
		local asc = spec.tree.classes[spec.curClassId].classes
		if asc and spec.curAscendClassId and asc[spec.curAscendClassId] then
			ascend_name = asc[spec.curAscendClassId].name
		end
	end
	local set = active_tree_set()
	return {
		tree_set = set,
		class = class_name,
		ascendancy = ascend_name,
		nodes = nodes,
		edges = edges,
		jewels = jewel_fingerprint(),
		mastery = mastery_fingerprint(),
		stats = {
			node_count = #nodes,
			edge_count = #edges,
			allocated_count = allocated,
			types = type_counts,
			support = support_counts,
			subgraph_count = subgraph_count,
		},
	}
end

local function ids_to_nodes(ids)
	local spec = build.spec
	local path = {}
	for _, raw_id in ipairs(ids or {}) do
		local id = tonumber(raw_id)
		local node = id and spec.nodes[id]
		if not node then
			return nil, id or raw_id
		end
		path[#path + 1] = node
	end
	return path
end

local function sync_loadouts()
	if build and build.SyncLoadouts then
		build:SyncLoadouts(true)
	end
end

local function active_loadout_name()
	if not build or not build.treeTab then
		return nil
	end
	local spec = build.treeTab.specList[build.treeTab.activeSpec]
	return spec and (spec.title or "Default") or nil
end

-- A tree by its own title: PoB writes "[0.5] " before the name of a tree of an older game version and then
-- doesn't find it by the name of the loadout.
local function tree_id_by_title(tree_tab, name)
	for id, spec in ipairs((tree_tab and tree_tab.specList) or {}) do
		if (spec.title or "Default") == name then return id end
	end
	return nil
end

-- Fallback for PoB2 builds without GetLoadoutByName/SetActiveLoadout; a loadout needs all its sets to resolve.
local function resolve_by_name(build_mode, name)
	local native = type(build_mode.GetLoadoutByName) == "function" and type(build_mode.SetActiveLoadout) == "function"
	if native then
		-- PoB breaks on a "{2}" that none of its sets has any more.
		local ok, loadout = pcall(build_mode.GetLoadoutByName, build_mode, name)
		if ok then
			if loadout then loadout.specId = loadout.specId or tree_id_by_title(build_mode.treeTab, name) end
			-- With a set missing PoB opens the first one in its place: the numbers would be of a mix.
			if not (loadout and loadout.specId and loadout.itemSetId and loadout.skillSetId and loadout.configSetId) then return nil, "not_found" end
			return loadout, "native"
		end
	end

	local tree_tab = build_mode.treeTab
	local items_tab = build_mode.itemsTab
	local skills_tab = build_mode.skillsTab
	local config_tab = build_mode.configTab
	if not (tree_tab and items_tab and skills_tab and config_tab
		and type(tree_tab.GetSpecList) == "function"
		and type(tree_tab.SetActiveSpec) == "function"
		and type(items_tab.SetActiveItemSet) == "function"
		and type(skills_tab.SetActiveSkillSet) == "function"
		and type(config_tab.SetActiveConfigSet) == "function") then
		return nil, native and "not_found" or "unsupported"
	end

	local function linked_set_id(special_links, value)
		local link_id = string.match(value, "%{(%w+)%}")
		local linked = link_id and special_links and special_links[link_id]
		return linked and linked.setId or nil
	end

	local function find_set_id(order_list, value, sets, special_links)
		for _, set_id in ipairs(order_list or {}) do
			local set = sets and sets[set_id]
			if set and value == (set.title or "Default") then
				return set_id
			end
		end
		return linked_set_id(special_links, value)
	end

	local function find_tree_id(tree_list, value, special_links)
		for id, title in ipairs(tree_list or {}) do
			if value == title then
				return id
			end
		end
		return tree_id_by_title(tree_tab, value) or linked_set_id(special_links, value)
	end

	local one_skill = #skills_tab.skillSetOrderList == 1
	local one_item = #items_tab.itemSetOrderList == 1
	local one_config = #config_tab.configSetOrderList == 1
	local spec_id = find_tree_id(tree_tab:GetSpecList(), name, build_mode.treeListSpecialLinks)
	local item_id = one_item and items_tab.itemSetOrderList[1]
		or find_set_id(items_tab.itemSetOrderList, name, items_tab.itemSets, build_mode.itemListSpecialLinks)
	local skill_id = one_skill and skills_tab.skillSetOrderList[1]
		or find_set_id(skills_tab.skillSetOrderList, name, skills_tab.skillSets, build_mode.skillListSpecialLinks)
	local config_id = one_config and config_tab.configSetOrderList[1]
		or find_set_id(config_tab.configSetOrderList, name, config_tab.configSets, build_mode.configListSpecialLinks)

	if not (spec_id and item_id and skill_id and config_id) then
		return nil, "not_found"
	end
	return {
		specId = spec_id,
		itemSetId = item_id,
		skillSetId = skill_id,
		configSetId = config_id,
	}, native and "native" or "legacy"
end

function M.resolve_loadout_compat(build_mode, name)
	local loadout, api = resolve_by_name(build_mode, name)
	if loadout or api ~= "not_found" then return loadout, api end
	-- The sets may carry the whole name PoB gives to a tree of an older game version ("[0_5] Mapa").
	local tree_tab = build_mode.treeTab
	local id = tree_id_by_title(tree_tab, name)
	local full = id and type(tree_tab.GetSpecList) == "function" and tree_tab:GetSpecList()[id]
	if not full or full == name then return nil, api end
	return resolve_by_name(build_mode, full)
end

function M.activate_loadout_compat(build_mode, loadout, api)
	if api == "native" then
		build_mode:SetActiveLoadout(loadout)
		return
	end

	-- This is the pre-managed-loadouts selection sequence from PoB2 Build.lua.
	if loadout.specId ~= build_mode.treeTab.activeSpec then
		build_mode.treeTab:SetActiveSpec(loadout.specId)
	end
	if loadout.itemSetId ~= build_mode.itemsTab.activeItemSetId then
		build_mode.itemsTab:SetActiveItemSet(loadout.itemSetId)
	end
	if loadout.skillSetId ~= build_mode.skillsTab.activeSkillSetId then
		build_mode.skillsTab:SetActiveSkillSet(loadout.skillSetId)
	end
	if loadout.configSetId ~= build_mode.configTab.activeConfigSetId then
		build_mode.configTab:SetActiveConfigSet(loadout.configSetId)
	end
	if type(build_mode.SyncLoadouts) == "function" then
		build_mode:SyncLoadouts(true)
	end
end

local function is_complete_loadout(name)
	local ok, loadout = pcall(M.resolve_loadout_compat, build, name)
	return ok and loadout and loadout.specId and loadout.itemSetId and loadout.skillSetId and loadout.configSetId
end

-- The ones PoB leaves out of loadoutsList: linked by "{1}" (only in its dropdown) and with a tree of an older game version.
local function other_loadouts(loadouts)
	local seen = {}
	for _, entry in ipairs(loadouts) do seen[entry.name] = true end
	local function add(name)
		if not seen[name] and is_complete_loadout(name) then
			loadouts[#loadouts + 1] = { name = name, index = #loadouts + 1 }
			seen[name] = true
		end
	end
	local controls = build.controls and build.controls.buildLoadouts
	for _, name in ipairs((controls and controls.list) or {}) do
		if type(name) == "string" and name:match("%{%w+%}$") then add(name) end
	end
	for _, spec in ipairs((build.treeTab and build.treeTab.specList) or {}) do
		local name = spec.title or "Default"
		if not name:match("%{[%w,]+%}") then add(name) end
	end
	return loadouts
end

local function list_tree_sets()
	local tab = build.treeTab
	local sets = {}
	local active = 1
	if tab then
		active = tab.activeSpec or 1
		for index, spec in ipairs(tab.specList or {}) do
			sets[#sets + 1] = {
				id = tostring(index),
				index = index,
				title = spec.title or ("Tree " .. tostring(index)),
				tree_version = spec.treeVersion,
				active = index == active,
			}
		end
	end
	return { tree_sets = sets, active_index = active }
end

local function set_active_tree_set(tree_set_id)
	local tab = build.treeTab
	if not tab then
		return list_tree_sets()
	end
	local index = tonumber(tree_set_id) or tab.activeSpec or 1
	if tab.specList[index] then
		tab:SetActiveSpec(index, true)
		build.spec = tab.specList[index]
		recalc()
	end
	return list_tree_sets()
end

local function sets_in_use(loadout)
	local tree, items, skills, config = build.treeTab, build.itemsTab, build.skillsTab, build.configTab
	if not (tree and items and skills and config) then
		return false
	end
	return loadout.specId ~= nil and loadout.specId == tree.activeSpec
		and loadout.itemSetId ~= nil and loadout.itemSetId == items.activeItemSetId
		and loadout.skillSetId ~= nil and loadout.skillSetId == skills.activeSkillSetId
		and loadout.configSetId ~= nil and loadout.configSetId == config.activeConfigSetId
end

-- The tree "Mapa {1,2}" is used by "Mapa {1}" and by "Mapa {2}": the active one is the one with all its sets in use.
local function active_among(loadouts)
	local name = active_loadout_name()
	for _, entry in ipairs(loadouts) do
		if entry.name == name then return name end
	end
	for _, entry in ipairs(loadouts) do
		local ok, loadout = pcall(M.resolve_loadout_compat, build, entry.name)
		if ok and loadout and sets_in_use(loadout) then return entry.name end
	end
	return name
end

local function list_loadouts()
	sync_loadouts()
	local loadouts = {}
	for index, spec in ipairs(build.loadoutsList or {}) do
		loadouts[#loadouts + 1] = {
			name = spec.title or "Default",
			index = index,
		}
	end
	other_loadouts(loadouts)
	local active = active_among(loadouts)
	STATE.active_loadout = active
	return {
		loadouts = loadouts,
		active = active,
	}
end

local function coerce_item_set_id(item_set_id)
	if item_set_id == nil or item_set_id == "" then
		return nil
	end
	local sets = build.itemsTab.itemSets
	if sets[item_set_id] then
		return item_set_id
	end
	local numeric = tonumber(item_set_id)
	if numeric ~= nil and sets[numeric] then
		return numeric
	end
	local as_string = tostring(item_set_id)
	if sets[as_string] then
		return as_string
	end
	return nil
end

local function list_item_sets()
	local item_sets = {}
	for order, set_id in ipairs(build.itemsTab.itemSetOrderList) do
		local set = build.itemsTab.itemSets[set_id]
		item_sets[#item_sets + 1] = {
			id = set_id,
			title = set and set.title or "",
			order = order,
			active = set_id == build.itemsTab.activeItemSetId,
		}
	end
	STATE.active_item_set_id = build.itemsTab.activeItemSetId
	return {
		item_sets = item_sets,
		active_id = build.itemsTab.activeItemSetId,
		follow_loadout = true,
	}
end

-- Forward-declared; defined next to main_skill_identity().
local settle_main_effect

-- Re-activating the active loadout with no recalc pending is a no-op; skip the costly full recalc.
local function loadout_is_active(loadout)
	return not build.buildFlag and sets_in_use(loadout)
end

local function set_active_loadout(name, force)
	if not name or name == "" then
		return list_loadouts()
	end
	sync_loadouts()
	local loadout, api = M.resolve_loadout_compat(build, name)
	if not loadout then
		if api == "unsupported" then
			error({
				code = "POB_LOADOUT_API_UNSUPPORTED",
				message = "Installed Path of Building version is incompatible with loadout switching. Update Path of Building and reload the build.",
			})
		end
		error({ code = "LOADOUT_NOT_FOUND", message = "unknown loadout: " .. tostring(name), details = { name = name } })
	end
	if force or not loadout_is_active(loadout) then
		M.activate_loadout_compat(build, loadout, api)
		-- The loadout may bring its own config set, still without the context.
		set_context_inputs()
		recalc()
	end
	settle_main_effect()
	STATE.weapon_set = nil
	STATE.active_loadout = active_loadout_name()
	STATE.active_item_set_id = build.itemsTab.activeItemSetId
	return {
		active = STATE.active_loadout,
		active_item_set_id = STATE.active_item_set_id,
		fingerprint = M.fingerprint_components(),
		metrics = collect_metrics(),
	}
end

local function set_active_item_set(item_set_id, force)
	if not item_set_id or item_set_id == "" then
		return list_item_sets()
	end
	local resolved = coerce_item_set_id(item_set_id)
	if not resolved then
		error({ code = "ITEM_SET_NOT_FOUND", message = "unknown item set: " .. tostring(item_set_id), details = { item_set_id = item_set_id } })
	end
	if force or build.buildFlag or resolved ~= build.itemsTab.activeItemSetId then
		build.itemsTab:SetActiveItemSet(resolved)
		recalc()
	end
	settle_main_effect()
	STATE.weapon_set = nil
	STATE.active_item_set_id = resolved
	return {
		active_id = resolved,
		fingerprint = M.fingerprint_components(),
		metrics = collect_metrics(),
	}
end

-- Stat-set labels are display-only; fingerprint the effect's stat IDs/flags and refuse ambiguous duplicates.
local STAT_SET_IDENTITY_CACHE = setmetatable({}, { __mode = "k" })

local function stat_set_signature(set)
	if type(set) ~= "table" then return "" end
	local ids = {}
	for _, id in ipairs(set.stats or {}) do
		if type(id) == "string" then ids[#ids + 1] = "s:" .. id end
	end
	for key, value in pairs(set.baseFlags or {}) do
		if value then ids[#ids + 1] = "f:" .. tostring(key) end
	end
	for key in pairs(set.statMap or {}) do
		ids[#ids + 1] = "m:" .. tostring(key)
	end
	for _, entry in ipairs(set.constantStats or {}) do
		if type(entry) == "table" and type(entry[1]) == "string" then
			ids[#ids + 1] = "c:" .. entry[1]
		end
	end
	table.sort(ids)
	return table.concat(ids, ";")
end

local function stat_set_catalog(granted)
	local cached = STAT_SET_IDENTITY_CACHE[granted]
	if cached then return cached end
	local sets = granted.statSets or {}
	local signatures, counts, catalog = {}, {}, {}
	for index, set in ipairs(sets) do
		local signature = stat_set_signature(set)
		signatures[index] = signature
		counts[signature] = (counts[signature] or 0) + 1
	end
	for index, set in ipairs(sets) do
		local signature = signatures[index]
		local unique = #sets == 1 or (signature ~= "" and counts[signature] == 1)
		catalog[index] = { set = set, key = unique and (granted.id .. ":" .. (#sets == 1 and "sole-set" or signature)) or "", resolved = unique }
	end
	STAT_SET_IDENTITY_CACHE[granted] = catalog
	return catalog
end

local function stat_set_has_stat(set, stat_id)
	if type(set) ~= "table" then return false end
	for _, id in ipairs(set.stats or {}) do
		if id == stat_id then return true end
	end
	return false
end

local function selected_stat_set(granted, src)
	if not granted then return 1, nil, "", false, 0 end
	local count = #(granted.statSets or {})
	local chosen = src and src.statSet and (src.statSet[granted.id] or src.statSet.index) or 1
	local entry = stat_set_catalog(granted)[chosen]
	if not entry then return chosen, nil, "", false, count end
	return chosen, entry.set, entry.key, entry.resolved, count
end

local PART_IDENTITY_CACHE = setmetatable({}, { __mode = "k" })

local function part_signature(part)
	local ids = {}
	for key, value in pairs(part) do
		if key ~= "name" and (type(value) == "boolean" or type(value) == "number") then
			ids[#ids + 1] = tostring(key) .. "=" .. tostring(value)
		end
	end
	for _, id in ipairs(part.stats or {}) do
		if type(id) == "string" then ids[#ids + 1] = "s:" .. id end
	end
	table.sort(ids)
	return table.concat(ids, ";")
end

local function part_catalog(granted)
	local cached = PART_IDENTITY_CACHE[granted]
	if cached then return cached end
	local parts = granted.parts or {}
	local signatures, counts, catalog = {}, {}, {}
	for index, part in ipairs(parts) do
		local signature = part_signature(part)
		signatures[index] = signature
		counts[signature] = (counts[signature] or 0) + 1
	end
	for index, part in ipairs(parts) do
		local signature = signatures[index]
		local unique = signature ~= "" and counts[signature] == 1
		catalog[index] = { part = part, key = unique and (granted.id .. ":" .. signature) or "", resolved = unique }
	end
	PART_IDENTITY_CACHE[granted] = catalog
	return catalog
end

local function selected_part(granted, src)
	local parts = granted and granted.parts or {}
	if #parts == 0 then return nil, "", (granted and granted.id or "") .. ":whole", true, 0 end
	if #parts == 1 then return 1, parts[1].name or "", granted.id .. ":sole-part", true, 1 end
	local index = src and src.skillPart or 1
	local entry = part_catalog(granted)[index]
	if not entry then return index, "", "", false, #parts end
	return index, entry.part.name or "", entry.key, entry.resolved, #parts
end

local function group_semantic_key(group)
	local gems = {}
	for index, gem in ipairs(group.gemList or {}) do
		local id = gem.gemData and gem.gemData.id or gem.skillId
			or (gem.grantedEffect and gem.grantedEffect.id) or ""
		gems[#gems + 1] = table.concat({
			tostring(index), tostring(id), tostring(gem.level or ""),
			tostring(gem.quality or ""), tostring(gem.enabled ~= false),
		}, ":")
	end
	return table.concat({
		group.source ~= nil and tostring(group.source) or "gem",
		tostring(group.slot or ""),
		tostring(group.label or ""),
		table.concat(gems, ","),
	}, "|")
end

local function effect_semantic_key(identity)
	if not identity then return "" end
	return table.concat({
		identity.group_id or "", identity.skill_id or "", identity.source_gem_id or "",
		tostring(identity.source_gem_index or ""), identity.stat_set_key or "",
		identity.part_key or "", identity.actor_id or "", identity.actor_skill or "",
	}, "|")
end

-- Groups whose saved ammo "Load" effect was redirected to the fired effect; weak-keyed by group.
local EFFECT_REDIRECTS = setmetatable({}, { __mode = "k" })

-- An ammo "Load" effect only carries parameters for the fired effect; its number is never a damage measure.
local function is_ammo_load_effect(granted, stat_data)
	return granted ~= nil and type(granted.skillTypes) == "table"
		and granted.skillTypes[SkillType.CrossbowAmmoSkill] == true
		and stat_set_has_stat(stat_data, "base_deal_no_damage")
end

-- Damage target: not marked no-damage by PoB data and not an ammo load action (evidence only, never names).
local DAMAGE_BEARING_FLAGS = { hit = true, dot = true, attack = true, spell = true, minion = true }

local function damage_target_state(granted, stat_data, src)
	if is_ammo_load_effect(granted, stat_data) then
		return false, "AMMO_LOAD_DEALS_NO_DAMAGE"
	end
	if stat_set_has_stat(stat_data, "base_deal_no_damage") then
		for flag, on in pairs(stat_data.baseFlags or {}) do
			if on and DAMAGE_BEARING_FLAGS[flag] then
				return true, ""
			end
		end
		if src and (src.skillMinionCalcs or src.skillMinion) then
			return true, ""
		end
		return false, "DECLARES_NO_DAMAGE"
	end
	return true, ""
end
M.damage_target_state = damage_target_state

local function group_identity(index, group, override_env, override_skill, override_selector)
	local selector = override_selector or group.mainActiveSkill or 1
	local skill = override_skill or (group.displaySkillList and group.displaySkillList[selector])
	local effect = skill and skill.activeEffect
	local granted = effect and effect.grantedEffect
	-- The selected stat set decides what multi-part skills measure; showAverage makes CombinedDPS per-hit.
	local src = effect and effect.srcInstance
	local source_gem_index = nil
	for gem_index, gem in ipairs(group.gemList or {}) do
		if gem == src then
			source_gem_index = gem_index
			break
		end
	end
	local stat_index, stat_data, stat_key, stat_resolved, stat_count = selected_stat_set(granted, src)
	local part_index, part_name, part_key, part_resolved, part_count = selected_part(granted, src)
	local flags = effect and effect.statSet and effect.statSet.skillFlags
	local env = override_env
	if env == nil and override_skill == nil and index == build.mainSocketGroup then
		env = build.calcsTab.mainEnv
	end
	local active = env and env.player and env.player.mainSkill
	local active_flags = active and active.skillFlags or flags or {}
	local staged = active_flags.multiStage or (part_count > 0 and granted.parts[part_index or 1] and granted.parts[part_index or 1].stages)
	local configured_stage = src and src.skillStageCount
	local stage_count = staged and (configured_stage or (active and active.skillData and active.skillData.stagesMin) or 1) or nil
	local calculation_mode = active_flags.channelRelease and "CHANNEL_RELEASE"
		or (active_flags.channel and "CHANNEL") or "DIRECT"
	local identity = {
		index = index,
		stat_set = stat_data and stat_data.label or "",
		stat_set_index = stat_index,
		stat_set_count = stat_count,
		stat_set_key = stat_key,
		stat_set_resolved = stat_resolved,
		part_index = part_index,
		part_name = part_name,
		part_key = part_key,
		part_resolved = part_resolved,
		part_count = part_count,
		stage_count = stage_count,
		stage_explicit = configured_stage ~= nil,
		calculation_mode = calculation_mode,
		actor_id = src and tostring(src.skillMinionCalcs or src.skillMinion or "") or "",
		actor_skill = src and tostring(src.skillMinionSkillCalcs or src.skillMinionSkill or "") or "",
		show_average = (flags and flags.showAverage) and true or false,
		-- Stat sets whose "hit" only carries an ailment; PoB still counts that hit in CombinedDPS.
		stat_set_no_hit_damage = stat_set_has_stat(stat_data, "display_statset_no_hit_damage"),
		ammo_load_effect = is_ammo_load_effect(granted, stat_data),
		damage_target = (damage_target_state(granted, stat_data, src)),
		damage_target_reason = select(2, damage_target_state(granted, stat_data, src)),
		effect_redirect = (function()
			local redirect = EFFECT_REDIRECTS[group]
			return redirect and redirect.to_selector == selector and redirect or nil
		end)(),
		-- Flags are only a hint (Djinn summon stat sets have empty baseFlags); skill_report must confirm.
		native_damage_candidate = ((flags and (flags.hit or flags.dot or flags.minion))
			or (src and (src.skillMinionCalcs or src.skillMinion))) and true or false,
		label = group.label or "",
		display_label = group.displayLabel or "",
		source = group.source or "",
		slot = group.slot or "",
		enabled = group.enabled and true or false,
		slot_enabled = group.slotEnabled ~= false,
		main_active_skill = group.mainActiveSkill or 1,
		effect_selector = selector,
		skill_name = granted and granted.name or "",
		skill_id = granted and granted.id or "",
		source_gem_id = effect and effect.gemData and effect.gemData.id
			or (src and src.gemData and src.gemData.id)
			or (src and src.skillId) or "",
		source_gem_index = source_gem_index,
		skill_level = effect and effect.level or nil,
		is_main = index == build.mainSocketGroup,
		gems = (function()
			local names = {}
			for _, gem in ipairs(group.gemList or {}) do
				names[#names + 1] = gem.nameSpec or ""
			end
			return names
		end)(),
	}
	identity.damage_owner = (identity.actor_id or "") ~= "" and "MINION" or "PLAYER"
	identity.output_table = identity.damage_owner == "MINION" and "mainOutput.Minion" or "mainOutput"
	identity.group_id = group_semantic_key(group)
	identity.semantic_id = effect_semantic_key(identity)
	return identity
end

local function component_reference(identity)
	return {
		semantic_id = identity.semantic_id,
		group_id = identity.group_id,
		effect_id = identity.skill_id,
		source_gem_id = identity.source_gem_id,
		source_gem_index = identity.source_gem_index,
		owner = identity.damage_owner or ((identity.actor_id or "") ~= "" and "MINION" or "PLAYER"),
		stat_set_key = identity.stat_set_key or "",
		part_key = identity.part_key or "",
		stage_count = identity.stage_count,
		calculation_mode = identity.calculation_mode or "DIRECT",
		output_table = identity.output_table or "mainOutput",
		group_selector = identity.index,
		effect_selector = identity.effect_selector,
		damage_target = identity.damage_target ~= false,
		damage_target_reason = identity.damage_target_reason or "",
	}
end

local function offense_output(override_out)
	local out = override_out or build.calcsTab.mainOutput or {}
	local row = {}
	for _, k in ipairs(ACTOR_OUTPUT_FIELDS) do
		row[k] = num(out[k])
	end
	for _, k in ipairs(PLAYER_AILMENT_FIELDS) do
		if type(out[k]) == "number" then row[k] = out[k] end
	end
	for _, k in ipairs(MODE_OUTPUT_FIELDS) do
		if type(out[k]) == "number" then row[k] = out[k] end
	end
	row.Minion = collect_actor_output(out.Minion)
	return row
end

local function effect_invariants(out, group)
	local values = {}
	out = out or {}
	for _, field in ipairs(EFFECT_INVARIANT_FIELDS) do
		local value = field == "GroupCount" and group.groupCount or out[field]
		if type(value) == "number" or type(value) == "boolean" then
			values[field] = value
		end
	end
	return values
end

local function per_hit_combined_signature(out)
	local combined, average, dps = out.CombinedDPS, out.AverageDamage, out.TotalDPS
	-- showAverage skills report CombinedDPS == AverageDamage while TotalDPS is the per-second rate.
	return type(combined) == "number" and type(average) == "number" and type(dps) == "number"
		and combined > 0 and dps > 0
		and math.abs(dps - combined) > math.max(0.000001, math.abs(combined) * 0.000001)
		and math.abs(combined - average) <= math.max(0.000001, math.abs(average) * 0.000001)
end

local function attach_damage_owner(identity)
	if not identity then return nil end
	local out = build.calcsTab.mainOutput or {}
	-- Some display-list skillFlags stay stale until a recalc; the per-hit output signature is stable.
	identity.show_average = identity.show_average or per_hit_combined_signature(out)
	if collect_actor_output(out.Minion) then
		identity.damage_owner = "MINION"
		identity.output_table = "mainOutput.Minion"
	else
		identity.damage_owner = "PLAYER"
		identity.output_table = "mainOutput"
	end
	identity.semantic_id = effect_semantic_key(identity)
	return identity
end

-- A recalc caches every active skill's env in GlobalCache.cachedData.MAIN, so a group can often be read without
-- switching mainSocketGroup. It is undocumented PoB state: anything unproven falls back to switch-and-recalc.

local function to_index_set(indices)
	if type(indices) ~= "table" then return nil end
	local set = {}
	for _, index in ipairs(indices) do
		set[tonumber(index)] = true
	end
	return set
end

-- Test-only opts; nil for every production call.
local function skill_report_opts_from_params(params)
	return {
		force_cache_miss_indices = to_index_set(params.force_cache_miss_indices),
		force_native_cache_unavailable = params.force_native_cache_unavailable and true or nil,
		corrupt_cache_indices = to_index_set(params.corrupt_cache_indices),
	}
end

-- Display-list rows aren't the calc-time tables; match through the stable gem/item source instance.
local function resolve_effect_active_skill(group, env, display_skill)
	if not (env and env.player and env.player.activeSkillList) then
		return nil
	end
	local wanted_effect = display_skill and display_skill.activeEffect
	local wanted_src = wanted_effect and wanted_effect.srcInstance
	local wanted_id = wanted_effect and wanted_effect.grantedEffect and wanted_effect.grantedEffect.id
	if not wanted_src or not wanted_id then
		return nil
	end
	for _, active_skill in ipairs(env.player.activeSkillList) do
		if active_skill.socketGroup == group and active_skill.activeEffect
			and active_skill.activeEffect.srcInstance == wanted_src
			and active_skill.activeEffect.grantedEffect
			and active_skill.activeEffect.grantedEffect.id == wanted_id then
			return active_skill
		end
	end
	return nil
end

-- Largest totem limit of the main group's totem skills, from GlobalCache (no extra frame).
group_totem_limit = function()
	local group = build.skillsTab and build.skillsTab.socketGroupList[build.mainSocketGroup]
	local main_env = build.calcsTab and build.calcsTab.mainEnv
	local cached = GlobalCache and GlobalCache.cachedData and GlobalCache.cachedData.MAIN
	if not (group and main_env and cached) then return nil end
	local best = nil
	for _, display_skill in ipairs(group.displaySkillList or {}) do
		local matched = resolve_effect_active_skill(group, main_env, display_skill)
		if matched then
			local ok, uuid = pcall(cacheSkillUUID, matched, main_env)
			local entry = ok and uuid and cached[uuid] or nil
			local player = type(entry) == "table" and type(entry.Env) == "table" and entry.Env.player or nil
			local skill = type(player) == "table" and player.mainSkill or nil
			local effect = type(skill) == "table" and skill.activeEffect or nil
			local flags = type(effect) == "table" and type(effect.statSet) == "table" and effect.statSet.skillFlags or nil
			local limit = type(player) == "table" and type(player.output) == "table" and player.output.ActiveTotemLimit or nil
			if type(flags) == "table" and flags.totem and type(limit) == "number" then
				best = math.max(best or 0, limit)
			end
		end
	end
	return best
end

local function resolve_group_active_skill(group, env)
	local skill = group.displaySkillList and group.displaySkillList[group.mainActiveSkill or 1]
	return resolve_effect_active_skill(group, env, skill)
end

-- One skill_report row from GlobalCache with zero frames; nil when anything can't be proven.
local function cached_group_report(index, group, opts)
	opts = opts or {}
	if opts.force_native_cache_unavailable then
		return nil
	end
	if opts.force_cache_miss_indices and opts.force_cache_miss_indices[index] then
		return nil
	end
	local main_env = build.calcsTab.mainEnv
	local matched = resolve_group_active_skill(group, main_env)
	if not matched then
		return nil
	end
	local cached = GlobalCache and GlobalCache.cachedData and GlobalCache.cachedData.MAIN
	if not cached then
		return nil
	end
	local ok, uuid = pcall(cacheSkillUUID, matched, main_env)
	if not ok or not uuid then
		return nil
	end
	if opts.corrupt_cache_indices and opts.corrupt_cache_indices[index] then
		-- Test-only: malformed entry to exercise the defensive checks.
		cached[uuid] = { Name = "corrupted-for-test" }
	end
	local entry = cached[uuid]
	if type(entry) ~= "table" or type(entry.Env) ~= "table"
		or type(entry.Env.player) ~= "table" or type(entry.Env.player.output) ~= "table" then
		return nil
	end
	local env = entry.Env
	local row = group_identity(index, group, env)
	row.output = offense_output(env.player.output)
	row.show_average = row.show_average or per_hit_combined_signature(env.player.output)
	row.damage_owner = row.output.Minion and "MINION" or "PLAYER"
	row.output_table = row.output.Minion and "mainOutput.Minion" or "mainOutput"
	row.semantic_id = effect_semantic_key(row)
	return row
end

local MAX_CALCULABLE_EFFECTS = 8

local function cached_effect_report(index, group, display_skill, selector, opts)
	opts = opts or {}
	local main_env = build.calcsTab.mainEnv
	local matched = resolve_effect_active_skill(group, main_env, display_skill)
	if not matched then return nil, "CACHE_IDENTITY_MISS" end
	local cached = GlobalCache and GlobalCache.cachedData and GlobalCache.cachedData.MAIN
	if not cached then return nil, "CACHE_UNAVAILABLE" end
	local ok, uuid = pcall(cacheSkillUUID, matched, main_env)
	if not ok or not uuid then return nil, "CACHE_KEY_UNAVAILABLE" end
	if opts.force_cache_miss then return nil, "CACHE_MISS" end
	if opts.malformed_cache then return nil, "MALFORMED_EFFECT_CACHE" end
	local entry = cached[uuid]
	if entry == nil then return nil, "CACHE_MISS" end
	if type(entry) ~= "table" or type(entry.Env) ~= "table"
		or type(entry.Env.player) ~= "table" or type(entry.Env.player.output) ~= "table"
		or type(entry.Env.player.mainSkill) ~= "table" then
		return nil, "MALFORMED_EFFECT_CACHE"
	end
	local cached_skill = entry.Env.player.mainSkill
	local wanted_effect = display_skill and display_skill.activeEffect
	local cached_effect = cached_skill.activeEffect
	if not (wanted_effect and cached_effect and wanted_effect.grantedEffect and cached_effect.grantedEffect
		and wanted_effect.srcInstance == cached_effect.srcInstance
		and wanted_effect.grantedEffect.id == cached_effect.grantedEffect.id) then
		return nil, "CACHE_IDENTITY_MISMATCH"
	end
	local env = entry.Env
	local identity = group_identity(index, group, env, cached_skill, selector)
	local output = offense_output(env.player.output)
	identity.show_average = identity.show_average or per_hit_combined_signature(env.player.output)
	identity.damage_owner = output.Minion and "MINION" or "PLAYER"
	identity.output_table = output.Minion and "mainOutput.Minion" or "mainOutput"
	identity.semantic_id = effect_semantic_key(identity)
	return {
		status = "MEASURED",
		cache_status = "HIT",
		selected = index == build.mainSocketGroup and selector == (group.mainActiveSkill or 1),
		enabled = group.enabled and group.slotEnabled ~= false,
		calculable = true,
		name = identity.skill_name,
		reference = component_reference(identity),
		output = output,
		invariants = effect_invariants(env.player.output, group),
	}, "HIT"
end

local function effect_catalog(indices, requested_max, opts)
	local maximum = math.max(1, math.min(tonumber(requested_max) or MAX_CALCULABLE_EFFECTS, MAX_CALCULABLE_EFFECTS))
	local selected = nil
	if type(indices) == "table" then
		selected = {}
		for _, index in ipairs(indices) do selected[tonumber(index)] = true end
	end
	local effects, total, hits, misses, malformed = {}, 0, 0, 0, 0
	for group_index, group in ipairs(build.skillsTab.socketGroupList) do
		if (not selected or selected[group_index]) and group.enabled and group.slotEnabled ~= false then
			for selector, display_skill in ipairs(group.displaySkillList or {}) do
				total = total + 1
				if #effects < maximum then
					local row, cache_status = cached_effect_report(group_index, group, display_skill, selector, opts)
					if row then
						hits = hits + 1
						effects[#effects + 1] = row
					else
						if cache_status == "MALFORMED_EFFECT_CACHE" or cache_status == "CACHE_IDENTITY_MISMATCH" then
							malformed = malformed + 1
						else
							misses = misses + 1
						end
						local identity = group_identity(group_index, group, nil, display_skill, selector)
						identity.damage_owner = (identity.actor_id or "") ~= "" and "MINION" or "PLAYER"
						identity.output_table = identity.damage_owner == "MINION" and "mainOutput.Minion" or "mainOutput"
						effects[#effects + 1] = {
							status = "UNAVAILABLE", cache_status = cache_status,
							selected = group_index == build.mainSocketGroup and selector == (group.mainActiveSkill or 1),
							enabled = true, calculable = true, name = identity.skill_name,
							reference = component_reference(identity),
							reason = cache_status,
						}
					end
				end
			end
		end
	end
	return {
		effects = effects,
		total_effects = total,
		max_effects = maximum,
		truncated = total > maximum,
		cache_stats = { hits = hits, misses = misses, malformed = malformed },
	}
end

-- Make each requested group main in turn, recalc, capture, then restore mainSocketGroup.
-- defer_restore_frame skips the trailing recalc; only safe when the caller recalcs before reading outputs again.
local function skill_report(indices, defer_restore_frame, opts)
	local t_report = PERF.on and perf_now() or 0
	local frames_before = PERF.frames
	local original = build.mainSocketGroup
	local groups = {}
	local selected = nil
	local requested = 0
	local cache_hits, cache_misses = 0, 0
	if type(indices) == "table" then
		selected = {}
		for _, index in ipairs(indices) do
			selected[tonumber(index)] = true
			requested = requested + 1
		end
	end
	local ok, err = pcall(function()
		for index, group in ipairs(build.skillsTab.socketGroupList) do
			local applicable = (not selected or selected[index]) and group.enabled and group.slotEnabled ~= false
				and group.displaySkillList and #group.displaySkillList > 0
			local row
			if applicable then
				-- Zero-frame GlobalCache path first; nil falls back to switch-and-recalc.
				row = cached_group_report(index, group, opts)
				if row then
					cache_hits = cache_hits + 1
				else
					cache_misses = cache_misses + 1
					row = group_identity(index, group)
					build.mainSocketGroup = index
					recalc()
					row.output = offense_output()
					-- displaySkillList is rebuilt by the recalc; refresh identity from it.
					local refreshed = group_identity(index, group)
					row.skill_name, row.skill_id, row.skill_level = refreshed.skill_name, refreshed.skill_id, refreshed.skill_level
					for _, field in ipairs({ "stat_set", "stat_set_index", "stat_set_count", "stat_set_key", "stat_set_resolved",
						"part_index", "part_name", "part_key", "part_resolved", "part_count", "stage_count",
						"stage_explicit", "calculation_mode", "stat_set_no_hit_damage" }) do
						row[field] = refreshed[field]
					end
					row.show_average = refreshed.show_average or per_hit_combined_signature(build.calcsTab.mainOutput or {})
					row.damage_owner = row.output.Minion and "MINION" or "PLAYER"
					row.output_table = row.output.Minion and "mainOutput.Minion" or "mainOutput"
					row.semantic_id = effect_semantic_key(row)
				end
			else
				row = group_identity(index, group)
			end
			row.is_main = index == original
			groups[#groups + 1] = row
		end
	end)
	build.mainSocketGroup = original
	if not defer_restore_frame then
		recalc()
	end
	if PERF.on then
		PERF.marks.native_discovery_ms = (PERF.marks.native_discovery_ms or 0) + (perf_now() - t_report)
		PERF.marks.native_discovery_calls = (PERF.marks.native_discovery_calls or 0) + 1
		PERF.marks.native_discovery_frames = (PERF.marks.native_discovery_frames or 0) + (PERF.frames - frames_before)
		PERF.marks.native_cache_hits = (PERF.marks.native_cache_hits or 0) + cache_hits
		PERF.marks.native_cache_misses = (PERF.marks.native_cache_misses or 0) + cache_misses
		PERF.native_calls = PERF.native_calls or {}
		PERF.native_calls[#PERF.native_calls + 1] = {
			requested_groups = requested,
			frames = PERF.frames - frames_before,
			ms = perf_now() - t_report,
			cache_hits = cache_hits,
			cache_misses = cache_misses,
		}
	end
	if not ok then
		error({ code = "CALC_FAILED", message = "skill report failed: " .. tostring(err) })
	end
	-- With a deferred restore mainOutput belongs to the last group read: no metrics rather than wrong ones.
	local report_metrics = nil
	if not defer_restore_frame then
		report_metrics = collect_metrics()
	end
	return {
		main_socket_group = original,
		groups = groups,
		metrics = report_metrics,
		cache_stats = { hits = cache_hits, misses = cache_misses },
	}
end

-- Read-only: PoB's own FullDPS membership and results.
local function composition_audit()
	local out = build.calcsTab.mainOutput or {}
	local entries = {}
	for _, entry in ipairs(out.SkillDPS or {}) do
		entries[#entries + 1] = {
			name = entry.name or "",
			dps = type(entry.dps) == "number" and entry.dps or nil,
			count = type(entry.count) == "number" and entry.count or nil,
			trigger = entry.trigger or "",
			source = entry.source or "",
			skill_part = entry.skillPart or "",
		}
	end
	local included = {}
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		if group.includeInFullDPS then
			local identity = group_identity(index, group)
			included[#included + 1] = {
				index = index, skill_id = identity.skill_id, skill_name = identity.skill_name,
				stat_set_key = identity.stat_set_key, part_key = identity.part_key,
				group_count = group.groupCount, enabled = group.enabled and true or false,
			}
		end
	end
	return { full_dps = num(out.FullDPS), full_dot_dps = num(out.FullDotDPS), entries = entries, included = included }
end

local function main_skill_identity()
	local index = build.mainSocketGroup
	local group = build.skillsTab.socketGroupList[index]
	if not group then
		return nil
	end
	return attach_damage_owner(group_identity(index, group))
end

-- Pair an ammo "Load" effect with the fired effect of the same gem instance (PoB's calcCrossbowAmmoStats rule); never guesses.
function M.pair_ammo_effects(entries, selector)
	local current = entries[selector]
	if not current or not is_ammo_load_effect(current.granted, current.stat_data) then
		return nil, "NOT_AMMO_LOAD"
	end
	local target, count = nil, 0
	for other_selector, other in ipairs(entries) do
		local types = other.granted and other.granted.skillTypes
		if other_selector ~= selector and other.instance == current.instance and type(types) == "table"
			and types[SkillType.CrossbowSkill] and not types[SkillType.CrossbowAmmoSkill] then
			count = count + 1
			target = other_selector
		end
	end
	if count == 0 then
		return nil, "NO_FIRED_SIBLING"
	end
	if count > 1 then
		return nil, "AMBIGUOUS_FIRED_SIBLINGS"
	end
	return target, "OK"
end

-- Ammo gems list [fired, load], so a saved mainActiveSkill=2 is the load action: redirect the main group in memory only.
settle_main_effect = function()
	local index = build.mainSocketGroup
	local group = build.skillsTab.socketGroupList[index]
	local list = group and group.displaySkillList
	if not list then
		return false
	end
	local selector = group.mainActiveSkill or 1
	local entries = {}
	for entry_selector, skill in ipairs(list) do
		local effect = skill.activeEffect
		local granted = effect and effect.grantedEffect
		local _, stat_data = selected_stat_set(granted, effect and effect.srcInstance)
		entries[entry_selector] = { granted = granted, instance = effect and effect.srcInstance, stat_data = stat_data }
	end
	local target = M.pair_ammo_effects(entries, selector)
	if not target then
		return false
	end
	local from = group_identity(index, group)
	group.mainActiveSkill = target
	group.mainActiveSkillCalcs = target
	recalc()
	local to = group_identity(index, group)
	EFFECT_REDIRECTS[group] = {
		reason = "AMMO_LOAD_DEALS_NO_DAMAGE",
		group_index = index,
		from_selector = selector,
		from_skill_id = from.skill_id,
		from_skill_name = from.skill_name,
		from_stat_set = from.stat_set,
		to_selector = target,
		to_skill_id = to.skill_id,
		to_skill_name = to.skill_name,
		to_stat_set = to.stat_set,
	}
	return true
end

-- Read-only audit of multi-effect and ammo gems from PoB data; needs no build.
local function describe_effect(granted)
	local types = {}
	for id, on in pairs(granted.skillTypes or {}) do
		if on then types[#types + 1] = SkillTypeName[id] or tostring(id) end
	end
	table.sort(types)
	local function string_keys(tbl)
		local keys = {}
		for key in pairs(type(tbl) == "table" and tbl or {}) do
			if type(key) == "string" then keys[#keys + 1] = key end
		end
		table.sort(keys)
		return keys
	end
	local sets = {}
	for set_index, set in ipairs(granted.statSets or {}) do
		local flags = {}
		for key, on in pairs(set.baseFlags or {}) do
			if on then flags[#flags + 1] = tostring(key) end
		end
		table.sort(flags)
		sets[set_index] = {
			label = set.label or "",
			base_flags = flags,
			base_deal_no_damage = stat_set_has_stat(set, "base_deal_no_damage"),
			no_hit_damage = stat_set_has_stat(set, "display_statset_no_hit_damage"),
			level_keys = string_keys(set.levels and set.levels[1]),
		}
	end
	return {
		id = granted.id,
		name = granted.name or "",
		hidden = granted.hidden and true or false,
		support = granted.support and true or false,
		cast_time = granted.castTime,
		skill_types = types,
		stat_sets = sets,
		part_count = #(granted.parts or {}),
		level_keys = string_keys(granted.levels and granted.levels[1]),
	}
end

local function describe_gem_effects()
	local ids = {}
	for gem_id in pairs(data.gems) do ids[#ids + 1] = gem_id end
	table.sort(ids)
	local gems = {}
	for _, gem_id in ipairs(ids) do
		local gem = data.gems[gem_id]
		local list = gem.grantedEffectList or { gem.grantedEffect }
		local has_ammo = false
		for _, granted in ipairs(list) do
			if granted.skillTypes and granted.skillTypes[SkillType.CrossbowAmmoSkill] then has_ammo = true end
		end
		if gem.grantedEffect and not gem.grantedEffect.support and (#list >= 2 or has_ammo) then
			local entries, effects = {}, {}
			for effect_index, granted in ipairs(list) do
				entries[effect_index] = { granted = granted, instance = gem, stat_data = (granted.statSets or {})[1] }
			end
			for effect_index, granted in ipairs(list) do
				local row = describe_effect(granted)
				row.index = effect_index
				local target, status = M.pair_ammo_effects(entries, effect_index)
				row.ammo_pairing = { status = status, fired_index = target }
				effects[effect_index] = row
			end
			gems[#gems + 1] = {
				gem_id = gem_id,
				name = gem.name or "",
				base_type_name = gem.baseTypeName or "",
				variant_id = gem.variantId or "",
				granted_effect_id = gem.grantedEffectId or "",
				display_order = gem.grantedEffectDisplayOrder,
				effects = effects,
			}
		end
	end
	return gems
end

local function listed_full_dps_skills()
	local names = {}
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		if group.includeInFullDPS and group.enabled and group.slotEnabled ~= false then
			local identity = group_identity(index, group)
			local name = identity.skill_name ~= "" and identity.skill_name or identity.display_label
			if name ~= "" then
				names[#names + 1] = name
			end
		end
	end
	table.sort(names)
	return names
end

-- Allocated passives that transform an equipped item's base type; `modeled` is whether PoB parsed that line.
local function item_base_transforms()
	local out = {}
	for _, id in ipairs(sorted_keys(build.spec.allocNodes)) do
		local node = build.spec.allocNodes[id]
		for index, line in ipairs(node.sd or {}) do
			local slot, base = line:match("^(%a+) you equip have their Base Type transformed to (.-) while equipped")
			if slot then
				local mod = node.mods and node.mods[index]
				out[#out + 1] = {
					node_id = id,
					node = node.dn or node.name or "",
					slot = slot,
					transformed_base = base,
					modeled = (mod and mod.list and not mod.extra) and true or false,
				}
			end
		end
	end
	return out
end

local function build_info()
	local spec = build.spec
	local class_name = nil
	local ascend_name = nil
	if spec.tree and spec.curClassId and spec.tree.classes[spec.curClassId] then
		class_name = spec.tree.classes[spec.curClassId].name
		local asc = spec.tree.classes[spec.curClassId].classes
		if asc and spec.curAscendClassId and asc[spec.curAscendClassId] then
			ascend_name = asc[spec.curAscendClassId].name
		end
	end
	local main_group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	local native_damage_groups = {}
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		if group.enabled and group.slotEnabled ~= false then
			local identity = group_identity(index, group)
			if identity.native_damage_candidate then native_damage_groups[#native_damage_groups + 1] = index end
		end
	end
	return {
		build_name = build.buildName,
		class = class_name,
		ascendancy = ascend_name,
		main_skill = main_group and main_group.label or nil,
		main_skill_identity = main_skill_identity(),
		main_socket_group = build.mainSocketGroup,
		full_dps_skills = listed_full_dps_skills(),
		native_damage_group_indices = native_damage_groups,
		item_base_transforms = item_base_transforms(),
		effect_catalog = effect_catalog({ build.mainSocketGroup }, MAX_CALCULABLE_EFFECTS),
		skill_group_count = #build.skillsTab.socketGroupList,
		passive_nodes = select(1, build.spec:CountAllocNodes()),
		ascendancy_nodes = select(2, build.spec:CountAllocNodes()),
		active_loadout = STATE.active_loadout or active_loadout_name(),
		active_item_set_id = STATE.active_item_set_id or build.itemsTab.activeItemSetId,
		-- Ordinary Item Check never switches the weapon set; explicit contextual requests do.
		weapon_set = weapon_set_number(),
		use_second_weapon_set = weapon_set_number() == 2,
		active_skill_set_id = build.skillsTab and build.skillsTab.activeSkillSetId or nil,
	}
end

-- Same granted skill, source kind, slot, stat set and setup; never list position or label.
local function skill_key(identity)
	if not identity then
		return ""
	end
	local kind = (identity.source ~= "" and "item") or "gem"
	return table.concat({
		identity.skill_id or "",
		kind,
		identity.slot or "",
		identity.stat_set_key or "",
		identity.actor_id or "",
		identity.actor_skill or "",
		table.concat(identity.gems or {}, ","),
	}, "|")
end

-- After an item swap, keep PoB's main skill on the baseline's skill.
local function pin_main_skill(baseline_identity)
	local current = main_skill_identity()
	local wanted = skill_key(baseline_identity)
	if wanted == "" or skill_key(current) == wanted then
		return current, false, false
	end
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		local identity = group_identity(index, group)
		if skill_key(identity) == wanted then
			build.mainSocketGroup = index
			recalc()
			return main_skill_identity(), true, false
		end
	end
	return current, false, true
end

-- Equipment only, without the costly full-tree walk of M.fingerprint_components().
local function equipment_snapshot()
	local equipment = {}
	for _, slot_name in ipairs(slot_names()) do
		equipment[slot_name] = slot_item_raw(slot_name) or ""
	end
	return equipment
end

-- Raw physical slot keys, no weapon-set translation, so placement isolation sees which slot changed.
local function physical_equipment_snapshot()
	local equipment = {}
	for _, slot_name in ipairs(slot_names()) do
		local slot = build.itemsTab.slots[slot_name]
		local item = slot and slot.selItemId and build.itemsTab.items[slot.selItemId]
		equipment[slot_name] = (item and item.raw) or ""
	end
	return equipment
end

function M.fingerprint_components()
	local equipment = equipment_snapshot()
	local config = {}
	for _, k in ipairs(CONTEXT_INPUTS) do
		config[k] = build.configTab.input[k]
	end
	local main_group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	local main_identity = main_skill_identity()
	local set = active_tree_set()
	return {
		build_name = build.buildName,
		build_path = STATE.build_path,
		context = STATE.context,
		equipment = equipment,
		tree_nodes = tree_node_ids(),
		tree_set_index = set.index,
		tree_set_title = set.title,
		tree_version = set.tree_version,
		alloc_mode = set.alloc_mode,
		jewels = jewel_fingerprint(),
		mastery = mastery_fingerprint(),
		hash_overrides = override_fingerprint(),
		weapon_set_alloc = weapon_set_fingerprint(),
		config = config,
		main_skill = main_group and main_group.label or nil,
		main_socket_group = build.mainSocketGroup,
		main_skill_id = main_identity and main_identity.skill_id or "",
		main_skill_name = main_identity and main_identity.skill_name or "",
		main_effect_semantic_id = main_identity and main_identity.semantic_id or "",
		main_effect_group_id = main_identity and main_identity.group_id or "",
		main_effect_source_gem_id = main_identity and main_identity.source_gem_id or "",
		main_stat_set = main_identity and main_identity.stat_set or "",
		main_stat_set_key = main_identity and main_identity.stat_set_key or "",
		main_part_index = main_identity and main_identity.part_index or nil,
		main_part_name = main_identity and main_identity.part_name or "",
		main_part_key = main_identity and main_identity.part_key or "",
		main_stage_count = main_identity and main_identity.stage_count or nil,
		main_calculation_mode = main_identity and main_identity.calculation_mode or "DIRECT",
		main_actor_id = main_identity and main_identity.actor_id or "",
		main_actor_skill = main_identity and main_identity.actor_skill or "",
		main_damage_owner = main_identity and main_identity.damage_owner or "PLAYER",
		main_output_table = main_identity and main_identity.output_table or "mainOutput",
		active_loadout = STATE.active_loadout or active_loadout_name(),
		active_item_set_id = STATE.active_item_set_id or (build.itemsTab and build.itemsTab.activeItemSetId or nil),
		-- Part of the fingerprint so a set-1 result is never reused for set-2.
		weapon_set = weapon_set_number(),
		use_second_weapon_set = weapon_set_number() == 2,
		active_skill_set_id = build.skillsTab and build.skillsTab.activeSkillSetId or nil,
	}
end

-- item_cache parses/adds the same candidate text once per batch; SetSelItemId still re-validates each slot.
local function set_item(slot_name, raw, item_cache)
	local it = build.itemsTab
	local slot = it.slots[active_weapon_slot(slot_name)]
	if not slot then
		error({ code = "SLOT_INVALID", message = "unknown slot: " .. tostring(slot_name), details = { slot = slot_name } })
	end
	if not raw then
		slot:SetSelItemId(0)
		it:PopulateSlots()
		build.buildFlag = true
		return nil
	end
	local cached_id = item_cache and item_cache[raw]
	if cached_id and it.items[cached_id] then
		local ok, err = pcall(function()
			slot:SetSelItemId(cached_id)
			it:PopulateSlots()
		end)
		if not ok then
			error({ code = "ITEM_INCOMPATIBLE", message = tostring(err), details = { slot = slot_name } })
		end
		build.buildFlag = true
		return cached_id, true
	end
	local item = new("Item")
	local ok, err = pcall(function() item:ParseRaw(raw) end)
	if not ok then
		error({ code = "ITEM_PARSE_FAILED", message = tostring(err), details = { slot = slot_name } })
	end
	-- ParseRaw accepts garbage without raising; an item without a base must never enter the build.
	if not item.base then
		error({ code = "ITEM_PARSE_FAILED", message = "item has no recognised base type", details = { slot = slot_name } })
	end
	it:AddItem(item, true)
	ok, err = pcall(function()
		slot:SetSelItemId(item.id)
		it:PopulateSlots()
	end)
	if not ok then
		it.items[item.id] = nil
		for index, id in ipairs(it.itemOrderList) do
			if id == item.id then
				table.remove(it.itemOrderList, index)
				break
			end
		end
		error({ code = "ITEM_INCOMPATIBLE", message = tostring(err), details = { slot = slot_name } })
	end
	build.buildFlag = true
	if item_cache then
		item_cache[raw] = item.id
	end
	return item.id, false
end

local function normalize_raw(s)
	if not s then return "" end
	return (s:gsub("\r\n", "\n"):gsub("\r", "\n"))
end

local function floats_close(a, b, tol)
	if (a == nil) ~= (b == nil) then return false end
	a = num(a)
	b = num(b)
	-- NaN is not equal to itself: the same broken stat before and after is still a correct restore.
	if a == b or (a ~= a and b ~= b) then return true end
	return math.abs(a - b) <= tol
end

local function metrics_equal(a, b, tol)
	for _, k in ipairs(METRIC_FIELDS) do
		if not floats_close(a[k], b[k], tol) then
			return false, k, a[k], b[k]
		end
	end
	for _, field in ipairs(ACTOR_OUTPUT_FIELDS) do
		local k = "Minion." .. field
		if not floats_close(a[k], b[k], tol) then
			return false, k, a[k], b[k]
		end
	end
	for _, k in ipairs(PLAYER_AILMENT_FIELDS) do
		if not floats_close(a[k], b[k], tol) then
			return false, k, a[k], b[k]
		end
	end
	for _, k in ipairs(MODE_OUTPUT_FIELDS) do
		if not floats_close(a[k], b[k], tol) then
			return false, k, a[k], b[k]
		end
	end
	return true
end

local function equipment_equal(a, b)
	for slot, raw in pairs(a) do
		if (b[slot] or "") ~= (raw or "") then
			return false, slot
		end
	end
	for slot, raw in pairs(b) do
		if (a[slot] or "") ~= (raw or "") then
			return false, slot
		end
	end
	return true
end

-- Swapping an item replaces its item-granted socket group, so one comparison is a transaction: snapshot skills,
-- apply, measure the same main skill by identity, restore the items and group tables, verify.

-- The display lists too: PoB2 0.27 only rebuilds them for the weapon set in use, so one filled during the swap would stay.
local GROUP_STATE_FIELDS = {
	"enabled", "includeInFullDPS", "label", "mainActiveSkill", "mainActiveSkillCalcs", "groupCount",
	"displaySkillList", "displaySkillListCalcs", "set1", "set2", "set3", "source", "sourceItem",
}

-- PoB2 0.27 moves a skill to the other weapon set when the weapon under test cannot use it, and would measure the other weapon.
local function hold_weapon_sets(on)
	local skills = build.skillsTab
	if skills.ReconcileSocketGroupWeaponSets then
		skills.ReconcileSocketGroupWeaponSets = on and function() return false end or nil
	end
end

-- PoB makes a new group, without its supports, when another item grants the same skill: the player would move the supports over.
local function carry_granted_groups(slot_name, item)
	for _, skill in ipairs(item and item.grantedSkills or {}) do
		for _, group in ipairs(build.skillsTab.socketGroupList) do
			local gem = group.gemList[1]
			if group.slot == slot_name and gem and gem.skillId == skill.skillId and tostring(group.source):match("^Item:") then
				group.source = skill.source
				group.sourceItem = item
				break
			end
		end
	end
end

-- With the level on "Auto", an item that changes the passive points also changes the level, and it does not go back.
local function hold_level(on)
	if on then
		STATE.auto_level = STATE.auto_level or { level = build.characterLevel, auto = build.characterLevelAutoMode }
		build.characterLevelAutoMode = false
	elseif STATE.auto_level then
		build.characterLevel = STATE.auto_level.level
		build.characterLevelAutoMode = STATE.auto_level.auto
		STATE.auto_level = nil
	end
end

-- PoB caps "level" by attributes and character level on every calculation; "sourceLevel" is what the item grants.
local function set_granted_level(group, level, source_level)
	local gem = group.gemList[1]
	if not gem or (gem.level == level and gem.sourceLevel == source_level) then return end
	gem.level, gem.sourceLevel = level, source_level
	build.skillsTab:ProcessSocketGroup(group)
end

local function snapshot_skill_state()
	local list = build.skillsTab.socketGroupList
	local groups, states, levels = {}, {}, {}
	for i, group in ipairs(list) do
		groups[i] = group
		local state = {}
		for _, field in ipairs(GROUP_STATE_FIELDS) do
			state[field] = group[field]
		end
		states[i] = state
		local gem = group.source and group.gemList[1]
		levels[i] = gem and { level = gem.level, source_level = gem.sourceLevel }
	end
	return {
		list = list,
		groups = groups,
		states = states,
		levels = levels,
		main_index = build.mainSocketGroup,
		main_identity = main_skill_identity(),
	}
end

-- Must run before the recalc that follows re-equipping the original items.
local function restore_skill_state(snap)
	local list = snap.list
	for i = #list, 1, -1 do
		list[i] = nil
	end
	for i, group in ipairs(snap.groups) do
		list[i] = group
		for _, field in ipairs(GROUP_STATE_FIELDS) do
			group[field] = snap.states[i][field]
		end
		local levels = snap.levels[i]
		if levels then set_granted_level(group, levels.level, levels.source_level) end
	end
	build.mainSocketGroup = snap.main_index
end

-- The off hand that the weapon under test pushes out (a bow over wand and sceptre), or nil.
local TEST_ITEM_ID = -1
local function pushed_off_hand(slot_name, item)
	local it = build.itemsTab
	local off_name = slot_name:gsub("^Weapon 1", "Weapon 2")
	local off_slot, selected = it.slots[off_name], it.activeItemSet[slot_name]
	local off_item = off_name ~= slot_name and off_slot and it.items[off_slot.selItemId]
	if not off_item or not selected then return nil end
	local before = selected.selItemId
	selected.selItemId, it.items[TEST_ITEM_ID] = TEST_ITEM_ID, item
	local ok, fits = pcall(it.IsItemValidForSlot, it, off_item, off_name)
	selected.selItemId, it.items[TEST_ITEM_ID] = before, nil
	return ok and not fits and off_name or nil
end

-- PoB's quick calculator keeps the skills of the equipped item: turns those off and adds what the item under test grants.
-- Undone by restore_skill_state. Returns true when the main skill came with the item that goes out.
local function swap_granted_groups(slot_name, item)
	local list = build.skillsTab.socketGroupList
	local main_group = list[build.mainSocketGroup]
	local off_hand = pushed_off_hand(slot_name, item)
	carry_granted_groups(slot_name, item)
	local kept, removed = {}, {}
	for _, group in ipairs(list) do
		if (group.slot == slot_name or group.slot == off_hand) and tostring(group.source):match("^Item:") then
			if group.sourceItem == item then
				kept[group.gemList[1].skillId] = group
			else
				-- PoB still counts a disabled main skill in Full DPS.
				group.enabled, group.includeInFullDPS, removed[group] = false, false, true
			end
		end
	end
	for _, skill in ipairs(item and item.grantedSkills or {}) do
		local effect = data.skills[skill.skillId]
		if kept[skill.skillId] then
			set_granted_level(kept[skill.skillId], skill.level, skill.level)
		elseif effect then
			local group = {
				label = "", enabled = true, source = skill.source, sourceItem = item, slot = slot_name, noSupports = skill.noSupports,
				gemList = { {
					skillId = skill.skillId, nameSpec = effect.name, fromItem = true, sourceLevel = skill.level, level = skill.level, quality = 0,
					enabled = true, count = 1, corrupted = false, corruptLevel = 0, enableGlobal1 = true, enableGlobal2 = true,
					noSupports = skill.noSupports, noReservation = skill.noReservation, triggered = skill.triggered, triggerChance = skill.triggerChance,
				} },
			}
			list[#list + 1] = group
			build.skillsTab:ProcessSocketGroup(group)
		end
	end
	return main_group ~= nil and removed[main_group] == true
end

gde_hold_weapon_sets = hold_weapon_sets
gde_hold_level = hold_level
gde_carry_granted_groups = carry_granted_groups
gde_swap_granted_groups = swap_granted_groups
gde_snapshot_skill_state = snapshot_skill_state
gde_restore_skill_state = restore_skill_state

-- A belt with fewer charm slots makes PoB unequip charms and switch them off; putting them back does not switch them on.
local function snapshot_charm_state()
	local set = build.itemsTab.activeItemSet
	local active = {}
	for slot_name, slot in pairs(build.itemsTab.slots) do
		if slot.controls and slot.controls.activate then active[slot_name] = slot.active or false end
	end
	return { limit = set.charmLimit, active = active }
end

local function restore_charm_state(state)
	local set = build.itemsTab.activeItemSet
	for slot_name, active in pairs(state.active) do
		local slot = build.itemsTab.slots[slot_name]
		slot.active = active
		slot.controls.activate.state = active
		if set[slot_name] then set[slot_name].active = active end
	end
end

gde_snapshot_charm_state = snapshot_charm_state
gde_restore_charm_state = restore_charm_state

-- Unlike skill_key, it has to survive a pasted character and a PoB update: no list position, level or stat set.
local function choice_id(identity)
	return table.concat({
		identity.skill_id or "", identity.source ~= "" and "item" or "gem", identity.slot or "", table.concat(identity.gems or {}, ","),
	}, "|")
end

-- Every skill of the enabled groups. PoB2 0.27 leaves the list of a group empty until its weapon set is the one in use.
function M.each_skill(visit)
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		if group.enabled and group.slotEnabled ~= false then
			if #(group.displaySkillList or {}) == 0 and #(group.gemList or {}) > 0 then
				build.mainSocketGroup = index
				if not pcall(recalc) then STATE.healthy = true end
			end
			for selector, skill in ipairs(group.displaySkillList or {}) do
				local identity = group_identity(index, group, nil, skill, selector)
				if identity.skill_id ~= "" and visit(index, group, selector, identity) then return end
			end
		end
	end
end

-- The skill with this id or, when its gems changed, the same skill with the most supports in common.
function M.find_choice(wanted)
	local wanted_skill, wanted_gems = wanted:match("^([^|]*)|.*|([^|]*)$")
	local gems = {}
	for gem in (wanted_gems or ""):gmatch("[^,]+") do gems[gem] = true end
	local best, best_score
	M.each_skill(function(index, _, selector, identity)
		local exact = choice_id(identity) == wanted
		local score = 0
		for _, gem in ipairs(identity.gems) do
			if gems[gem] then score = score + 1 end
		end
		if exact or (identity.skill_id == wanted_skill and score > (best_score or -1)) then
			best, best_score = { index = index, selector = selector }, score
		end
		return exact
	end)
	return best
end

local function select_skill(index, selector)
	local group = build.skillsTab.socketGroupList[index]
	build.mainSocketGroup = index
	group.mainActiveSkill = selector
	group.mainActiveSkillCalcs = selector
	recalc()
end

-- Going back to the build's own skill, or changing the sets, needs a fresh load (pob-host-process.cjs).
function M.set_main_skill(wanted)
	-- PoB2 can create an item's group again in another position, and the main skill becomes another one.
	local kept = STATE.choice
	if kept and kept.wanted == wanted and kept.id == choice_id(main_skill_identity()) then return { id = kept.id } end
	STATE.choice = nil
	local snap = snapshot_skill_state()
	local found = M.find_choice(wanted)
	restore_skill_state(snap)
	if not found then
		recalc()
		return {}
	end
	select_skill(found.index, found.selector)
	STATE.weapon_set = nil
	STATE.choice = { wanted = wanted, id = choice_id(main_skill_identity()) }
	return { id = STATE.choice.id }
end

-- Makes every skill of the build the main one in turn, as picking it would, and puts the build back.
function M.measure_skills()
	local snap = snapshot_skill_state()
	local before = collect_metrics()
	local rows, seen = {}, {}
	local ok, err = pcall(M.each_skill, function(index, _, selector, identity)
		local id = choice_id(identity)
		if seen[id] or identity.damage_target == false then return end
		seen[id] = true
		if pcall(select_skill, index, selector) then
			rows[#rows + 1] = { id = id, identity = main_skill_identity(), metrics = collect_metrics() }
		else
			-- One skill PoB cannot calculate does not take the others with it.
			STATE.healthy = true
		end
	end)
	restore_skill_state(snap)
	recalc()
	-- Not exactly as before: the next load reads the file again.
	if not metrics_equal(collect_metrics(), before, 0.5) then STATE.revision = nil end
	if not ok then error(err) end
	return { skills = rows }
end

local function semantic_state()
	local main = main_skill_identity()
	local groups, full_dps, full_dps_config = {}, {}, {}
	for i, group in ipairs(build.skillsTab.socketGroupList) do
		local identity = group_identity(i, group)
		local signature = table.concat({
			skill_key(identity),
			tostring(group.enabled and true or false),
			tostring(group.includeInFullDPS and true or false),
			tostring(group.mainActiveSkill or 1),
			tostring(group.mainActiveSkillCalcs or 1),
			tostring(group.groupCount or 1),
		}, "#")
		groups[signature] = (groups[signature] or 0) + 1
		if group.includeInFullDPS then
			full_dps[#full_dps + 1] = identity.skill_name ~= "" and identity.skill_name or identity.display_label
			full_dps_config[#full_dps_config + 1] = table.concat({
				skill_key(identity), identity.part_key or "", tostring(identity.stage_count or ""),
				identity.calculation_mode or "", tostring(group.enabled and true or false),
				tostring(group.mainActiveSkill or 1), tostring(group.groupCount or 1),
			}, "#")
		end
	end
	table.sort(full_dps)
	table.sort(full_dps_config)
	return {
		main_key = skill_key(main),
		main_effect_semantic_id = main and main.semantic_id or "",
		main_skill = main and main.skill_name or "",
		stat_set = main and main.stat_set or "",
		stat_set_key = main and main.stat_set_key or "",
		part_key = main and main.part_key or "",
		stage_count = main and main.stage_count or nil,
		calculation_mode = main and main.calculation_mode or "",
		damage_owner = main and main.damage_owner or "PLAYER",
		output_table = main and main.output_table or "mainOutput",
		groups = groups,
		full_dps = full_dps,
		full_dps_config = full_dps_config,
		loadout = active_loadout_name(),
		item_set = build.itemsTab.activeItemSetId,
		tree_set = build.treeTab and build.treeTab.activeSpec or nil,
		weapon_set = weapon_set_number(),
		active_skill_set_id = build.skillsTab and build.skillsTab.activeSkillSetId or nil,
	}
end

local function semantic_summary(state)
	return {
		main_skill = state.main_skill,
		main_effect_semantic_id = state.main_effect_semantic_id,
		stat_set = state.stat_set,
		stat_set_key = state.stat_set_key,
		part_key = state.part_key,
		stage_count = state.stage_count,
		calculation_mode = state.calculation_mode,
		damage_owner = state.damage_owner,
		output_table = state.output_table,
		full_dps = state.full_dps,
		full_dps_config = state.full_dps_config,
		loadout = state.loadout,
		item_set = state.item_set,
		weapon_set = state.weapon_set,
		active_skill_set_id = state.active_skill_set_id,
	}
end

local function compare_semantic(a, b)
	if a.loadout ~= b.loadout or tostring(a.item_set) ~= tostring(b.item_set) or a.tree_set ~= b.tree_set then
		return "RESTORE_LOADOUT_MISMATCH"
	end
	if (a.weapon_set or 1) ~= (b.weapon_set or 1) then
		return "RESTORE_WEAPON_SET_MISMATCH"
	end
	if tostring(a.active_skill_set_id or "") ~= tostring(b.active_skill_set_id or "") then
		return "RESTORE_SKILL_SET_MISMATCH"
	end
	if a.main_key ~= b.main_key then
		if a.main_skill == b.main_skill and a.stat_set_key ~= b.stat_set_key then
			return "RESTORE_STAT_SET_MISMATCH"
		end
		return "RESTORE_PRIMARY_SKILL_MISMATCH"
	end
	if a.main_effect_semantic_id ~= b.main_effect_semantic_id then
		return "RESTORE_EFFECT_IDENTITY_MISMATCH"
	end
	if a.part_key ~= b.part_key then return "RESTORE_SKILL_PART_MISMATCH" end
	if a.stage_count ~= b.stage_count then return "RESTORE_STAGE_CONFIGURATION_MISMATCH" end
	if a.calculation_mode ~= b.calculation_mode then return "RESTORE_CALCULATION_MODE_MISMATCH" end
	if a.damage_owner ~= b.damage_owner or a.output_table ~= b.output_table then
		return "RESTORE_DAMAGE_OWNER_MISMATCH"
	end
	if table.concat(a.full_dps, "|") ~= table.concat(b.full_dps, "|") then
		return "RESTORE_FULLDPS_MISMATCH"
	end
	if table.concat(a.full_dps_config, "|") ~= table.concat(b.full_dps_config, "|") then
		return "RESTORE_FULLDPS_CONFIG_MISMATCH"
	end
	for signature, count in pairs(a.groups) do
		if b.groups[signature] ~= count then
			return "RESTORE_SKILL_GROUPS_MISMATCH"
		end
	end
	for signature, count in pairs(b.groups) do
		if a.groups[signature] ~= count then
			return "RESTORE_SKILL_GROUPS_MISMATCH"
		end
	end
	return nil
end

local function find_effect_by_reference(reference)
	if type(reference) ~= "table" or type(reference.semantic_id) ~= "string"
		or reference.semantic_id == "" or type(reference.group_id) ~= "string"
		or type(reference.effect_id) ~= "string" then
		return nil, nil, nil, "INVALID_EFFECT_REFERENCE"
	end
	local matches = {}
	for group_index, group in ipairs(build.skillsTab.socketGroupList) do
		if group.enabled and group.slotEnabled ~= false then
			for selector, display_skill in ipairs(group.displaySkillList or {}) do
				local identity = group_identity(group_index, group, nil, display_skill, selector)
				-- Calc-derived fields can differ between display list and cached effect; match by source, verify the full id after.
				if identity.group_id == reference.group_id
					and identity.skill_id == reference.effect_id
					and identity.source_gem_id == (reference.source_gem_id or "")
					and identity.source_gem_index == reference.source_gem_index
					and identity.stat_set_key == (reference.stat_set_key or "")
					and identity.part_key == (reference.part_key or "") then
					matches[#matches + 1] = { group_index, group, display_skill, selector }
				end
			end
		end
	end
	if #matches ~= 1 then
		return nil, nil, nil, #matches == 0 and "EFFECT_NOT_FOUND" or "EFFECT_IDENTITY_AMBIGUOUS"
	end
	return matches[1][1], matches[1][2], matches[1][3], nil, matches[1][4]
end

local function effect_calculation_matches(requested, actual)
	if type(requested) ~= "table" or type(actual) ~= "table" then return false end
	if requested.semantic_id ~= actual.semantic_id then return false end
	if (requested.stage_count or nil) ~= (actual.stage_count or nil) then return false end
	if (requested.calculation_mode or "DIRECT") ~= (actual.calculation_mode or "DIRECT") then return false end
	if (requested.output_table or "mainOutput") ~= (actual.output_table or "mainOutput") then return false end
	if (requested.owner or "PLAYER") ~= (actual.owner or "PLAYER") then return false end
	return true
end

local function read_effect_metrics(reference, opts)
	opts = opts or {}
	local group_index, group, display_skill, find_error, selector = find_effect_by_reference(reference)
	if not group then
		return { status = "UNAVAILABLE", reason = find_error, reference = reference }
	end
	local cached, cache_status = cached_effect_report(group_index, group, display_skill, selector, opts)
	if cached then
		if not cached.reference or not effect_calculation_matches(reference, cached.reference) then
			return {
				status = "UNAVAILABLE", reason = "CACHE_IDENTITY_MISMATCH",
				cache_status = "CACHE_IDENTITY_MISMATCH", reference = reference,
				restore = { status = "NOT_REQUIRED", pass = true },
			}
		end
		cached.source = "GLOBAL_CACHE"
		cached.restore = { status = "NOT_REQUIRED", pass = true }
		return cached
	end
	if cache_status == "MALFORMED_EFFECT_CACHE" or cache_status == "CACHE_IDENTITY_MISMATCH" then
		return {
			status = "UNAVAILABLE", reason = cache_status, cache_status = cache_status,
			reference = reference, restore = { status = "NOT_REQUIRED", pass = true },
		}
	end

	local snap = snapshot_skill_state()
	local baseline_semantic = semantic_state()
	local baseline_metrics = collect_metrics()
	local result
	local measured, measure_error = pcall(function()
		build.mainSocketGroup = group_index
		group.mainActiveSkill = selector
		group.mainActiveSkillCalcs = selector
		recalc()
		local identity = main_skill_identity()
		if not identity or identity.semantic_id ~= reference.semantic_id then
			error("selected effect identity did not match requested reference")
		end
		local out = build.calcsTab.mainOutput
		if opts.malformed_fallback or type(out) ~= "table" then
			result = {
				status = "UNAVAILABLE", reason = "MALFORMED_EFFECT_RESULT",
				reference = component_reference(identity), cache_status = cache_status,
			}
			return
		end
		identity = attach_damage_owner(identity)
		if not effect_calculation_matches(reference, component_reference(identity)) then
			error("selected effect calculation did not match requested reference")
		end
		result = {
			status = "MEASURED", source = "TRANSACTIONAL_RECALC", cache_status = cache_status,
			selected = true, enabled = true, calculable = true, name = identity.skill_name,
			reference = component_reference(identity), output = offense_output(out),
			invariants = effect_invariants(out, group),
		}
	end)

	local restored, restore_error = pcall(function()
		restore_skill_state(snap)
		recalc()
	end)
	if not restored then
		error({ code = "RESTORE_FAILED", message = tostring(restore_error), details = { reason = "EFFECT_RESTORE_EXCEPTION" } })
	end
	local semantic_error = compare_semantic(baseline_semantic, semantic_state())
	local metrics_ok, bad_metric, restored_value, baseline_value = metrics_equal(collect_metrics(), baseline_metrics, 0.5)
	if semantic_error or not metrics_ok then
		error({
			code = "RESTORE_FAILED", message = "effect inspection did not restore the selected calculation",
			details = {
				reason = semantic_error or "EFFECT_RESTORE_METRICS_MISMATCH",
				bad_metric = bad_metric, baseline_value = baseline_value, restored_value = restored_value,
			},
		})
	end
	if not measured then
		error({ code = "CALC_FAILED", message = "effect calculation failed: " .. tostring(measure_error) })
	end
	result.restore = {
		status = "OK", pass = true,
		main_effect_semantic_id = baseline_semantic.main_effect_semantic_id,
		stat_set_key = baseline_semantic.stat_set_key,
		part_key = baseline_semantic.part_key,
		stage_count = baseline_semantic.stage_count,
		calculation_mode = baseline_semantic.calculation_mode,
	}
	return result
end

-- The bridge owns the whole switch/recalc/read/restore/verify sequence; any restore mismatch is RESTORE_FAILED.

local function check_weapon_set_param(value)
	if value == nil then return nil end
	local target = tonumber(value)
	if target ~= 1 and target ~= 2 then
		error({ code = "CALC_FAILED", message = "weapon_set must be 1 or 2",
			details = { weapon_set = value } })
	end
	return target
end

local function read_effect_in_weapon_context(reference, target_set, opts)
	opts = opts or {}
	local original_set = weapon_set_number()
	local original_snap = snapshot_skill_state()
	local original_semantic = semantic_state()
	local original_metrics = collect_metrics()
	local original_equipment = equipment_snapshot()
	local frames = { context_settle = 0, restore_settle = 0 }
	if target_set ~= original_set then
		apply_weapon_set(target_set)
		recalc()
		frames.context_settle = frames.context_settle + 1
		if weapon_set_number() ~= target_set then
			local actual = weapon_set_number()
			pcall(function()
				apply_weapon_set(original_set)
				restore_skill_state(original_snap)
				recalc()
			end)
			error({ code = "CALC_FAILED", message = "requested weapon context did not activate",
				details = { requested_weapon_set = target_set, actual_weapon_set = actual } })
		end
	end
	local active = weapon_set_context()
	local ok, result = pcall(read_effect_metrics, reference, opts)
	if target_set ~= original_set then
		local restore_ok, restore_err = pcall(function()
			apply_weapon_set(original_set)
			restore_skill_state(original_snap)
			recalc()
		end)
		frames.restore_settle = frames.restore_settle + 1
		if not restore_ok then
			STATE.healthy = false
			error({ code = "RESTORE_FAILED", message = tostring(restore_err),
				details = { reason = "CONTEXT_RESTORE_EXCEPTION" } })
		end
		local semantic_error = compare_semantic(original_semantic, semantic_state())
		local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), original_equipment)
		local metrics_ok, bad_metric, restored_value, baseline_value =
			metrics_equal(collect_metrics(), original_metrics, 0.5)
		if semantic_error or not eq_ok or not metrics_ok then
			STATE.healthy = false
			error({ code = "RESTORE_FAILED",
				message = "weapon context switch did not restore the original calculation",
				details = {
					reason = semantic_error
						or ((not eq_ok) and "RESTORE_EQUIPMENT_MISMATCH")
						or "CONTEXT_RESTORE_METRICS_MISMATCH",
					bad_slot = bad_slot, bad_metric = bad_metric,
					baseline_value = baseline_value, restored_value = restored_value,
				},
			})
		end
	end
	if not ok then
		if type(result) == "table" and result.code then error(result) end
		error({ code = "CALC_FAILED", message = "contextual effect read failed: " .. tostring(result) })
	end
	-- A component absent in one set is UNAVAILABLE there, never zero.
	result.context = active
	result.requested_weapon_set = target_set
	result.frames = frames
	if result.status == "UNAVAILABLE" and result.reason == "EFFECT_NOT_FOUND" then
		result.reason = "NOT_VALID_IN_CONTEXT"
	end
	if result.restore == nil then
		result.restore = { status = (target_set == original_set) and "NOT_REQUIRED" or "OK", pass = true }
	end
	return result
end

-- Effect enumeration for an explicit weapon set, inside the same switch/restore envelope.
local function list_effects_in_weapon_context(indices, requested_max, target_set, opts)
	opts = opts or {}
	local original_set = weapon_set_number()
	local original_snap = snapshot_skill_state()
	local original_semantic = semantic_state()
	local original_metrics = collect_metrics()
	local original_equipment = equipment_snapshot()
	local frames = { context_settle = 0, restore_settle = 0 }
	if target_set ~= original_set then
		apply_weapon_set(target_set)
		recalc()
		frames.context_settle = frames.context_settle + 1
		if weapon_set_number() ~= target_set then
			local actual = weapon_set_number()
			pcall(function()
				apply_weapon_set(original_set)
				restore_skill_state(original_snap)
				recalc()
			end)
			error({ code = "CALC_FAILED", message = "requested weapon context did not activate",
				details = { requested_weapon_set = target_set, actual_weapon_set = actual } })
		end
	end
	local active = weapon_set_context()
	local ok, catalog = pcall(effect_catalog, indices, requested_max, opts)
	if target_set ~= original_set then
		local restore_ok, restore_err = pcall(function()
			apply_weapon_set(original_set)
			restore_skill_state(original_snap)
			recalc()
		end)
		frames.restore_settle = frames.restore_settle + 1
		if not restore_ok then
			STATE.healthy = false
			error({ code = "RESTORE_FAILED", message = tostring(restore_err),
				details = { reason = "CONTEXT_RESTORE_EXCEPTION" } })
		end
		local semantic_error = compare_semantic(original_semantic, semantic_state())
		local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), original_equipment)
		local metrics_ok, bad_metric, restored_value, baseline_value =
			metrics_equal(collect_metrics(), original_metrics, 0.5)
		if semantic_error or not eq_ok or not metrics_ok then
			STATE.healthy = false
			error({ code = "RESTORE_FAILED",
				message = "weapon context switch did not restore the original calculation",
				details = {
					reason = semantic_error
						or ((not eq_ok) and "RESTORE_EQUIPMENT_MISMATCH")
						or "CONTEXT_RESTORE_METRICS_MISMATCH",
					bad_slot = bad_slot, bad_metric = bad_metric,
					baseline_value = baseline_value, restored_value = restored_value,
				},
			})
		end
	end
	if not ok then
		if type(catalog) == "table" and catalog.code then error(catalog) end
		error({ code = "CALC_FAILED", message = "contextual catalog enumeration failed: " .. tostring(catalog) })
	end
	catalog.context = active
	catalog.requested_weapon_set = target_set
	catalog.frames = frames
	return catalog
end

-- Structural half of compare_semantic: only fields rebuilt by every recalc or never written by it. Calc-derived
-- fields (stage_count, calculation_mode, damage_owner, output_table, full_dps_config) are left to tx_finish.
local function compare_semantic_structural(a, b)
	if a.loadout ~= b.loadout or tostring(a.item_set) ~= tostring(b.item_set) or a.tree_set ~= b.tree_set then
		return "RESTORE_LOADOUT_MISMATCH"
	end
	if (a.weapon_set or 1) ~= (b.weapon_set or 1) then
		return "RESTORE_WEAPON_SET_MISMATCH"
	end
	if tostring(a.active_skill_set_id or "") ~= tostring(b.active_skill_set_id or "") then
		return "RESTORE_SKILL_SET_MISMATCH"
	end
	if a.main_key ~= b.main_key then
		if a.main_skill == b.main_skill and a.stat_set_key ~= b.stat_set_key then
			return "RESTORE_STAT_SET_MISMATCH"
		end
		return "RESTORE_PRIMARY_SKILL_MISMATCH"
	end
	if a.part_key ~= b.part_key then return "RESTORE_SKILL_PART_MISMATCH" end
	if table.concat(a.full_dps, "|") ~= table.concat(b.full_dps, "|") then
		return "RESTORE_FULLDPS_MISMATCH"
	end
	for signature, count in pairs(a.groups) do
		if b.groups[signature] ~= count then
			return "RESTORE_SKILL_GROUPS_MISMATCH"
		end
	end
	for signature, count in pairs(b.groups) do
		if a.groups[signature] ~= count then
			return "RESTORE_SKILL_GROUPS_MISMATCH"
		end
	end
	return nil
end

local function discard_item(item_id)
	local it = build.itemsTab
	if not item_id or not it.items[item_id] then
		return
	end
	for _, slot in pairs(it.slots) do
		if slot.selItemId == item_id then
			return
		end
	end
	for _, item_set in pairs(it.itemSets or {}) do
		for _, entry in pairs(item_set) do
			if type(entry) == "table" and entry.selItemId == item_id then
				return
			end
		end
	end
	it.items[item_id] = nil
	for index, id in ipairs(it.itemOrderList) do
		if id == item_id then
			table.remove(it.itemOrderList, index)
			break
		end
	end
end

local function component_delta(before_out, after_out)
	before_out = before_out or {}
	after_out = after_out or {}
	local fields = {}
	for _, k in ipairs(ACTOR_OUTPUT_FIELDS) do fields[#fields + 1] = k end
	for _, k in ipairs(PLAYER_AILMENT_FIELDS) do fields[#fields + 1] = k end
	local entries = {}
	for _, field in ipairs(fields) do
		local before, after = before_out[field], after_out[field]
		if type(before) == "number" and type(after) == "number" then
			local entry = { before = before, after = after, absolute = after - before, relative_pct = nil }
			if math.abs(before) > 0.5 then
				entry.relative_pct = (after / before - 1.0) * 100.0
			end
			entries[field] = entry
		end
	end
	return entries
end

local function evaluate_effect_candidate_in_context(params)
	params = params or {}
	local reference = params.reference
	if type(reference) ~= "table" then
		error({ code = "CALC_FAILED", message = "reference is required" })
	end
	local target_set = check_weapon_set_param(params.weapon_set)
	if target_set == nil then
		error({ code = "CALC_FAILED", message = "weapon_set is required" })
	end
	local physical_slot = params.physical_slot
	if PHYSICAL_WEAPON_SLOTS[physical_slot] == nil then
		error({ code = "SLOT_INVALID", message = "unknown physical weapon slot: " .. tostring(physical_slot),
			details = { slot = physical_slot } })
	end
	if PHYSICAL_WEAPON_SLOTS[physical_slot] ~= target_set then
		error({ code = "CALC_FAILED", message = "physical slot does not belong to the requested weapon set",
			details = { physical_slot = physical_slot, weapon_set = target_set } })
	end
	if params.item_raw == nil then
		error({ code = "ITEM_PARSE_FAILED", message = "item_raw is required" })
	end
	local tolerance = params.tolerance or 0.5
	local frames = { context_settle = 0, candidate_settle = 0, restore_settle = 0 }

	local it = build.itemsTab
	local original_set = weapon_set_number()
	local original_snap = snapshot_skill_state()
	local original_semantic = semantic_state()
	local original_metrics = collect_metrics()
	local original_equipment = equipment_snapshot()
	local original_physical_equipment = physical_equipment_snapshot()
	local opposite_slot = physical_slot:match(" Swap$") and physical_slot:gsub(" Swap$", "")
		or (physical_slot .. " Swap")
	local original_opposite_raw = slot_item_raw_physical(opposite_slot)
	local created = {}
	-- Every slot: PoB may disturb a paired slot (e.g. the same-set offhand).
	local original_selection = {}
	for slot_name, slot in pairs(it.slots) do
		original_selection[slot_name] = slot.selItemId or 0
	end

	local function fail_restore(details)
		STATE.healthy = false
		error({ code = "RESTORE_FAILED", message = "contextual candidate evaluation did not restore the original build",
			details = details })
	end

	local function restore_all()
		for slot_name, item_id in pairs(original_selection) do
			local slot = it.slots[slot_name]
			if slot and slot.selItemId ~= item_id then
				slot:SetSelItemId(item_id)
			end
		end
		for _, item_id in ipairs(created) do
			discard_item(item_id)
		end
		created = {}
		it:PopulateSlots()
		apply_weapon_set(original_set)
		restore_skill_state(original_snap)
		if params.test_fault == "corrupt_restore" then
			build.mainSocketGroup = (original_snap.main_index % #original_snap.list) + 1
		end
		recalc()
		frames.restore_settle = frames.restore_settle + 1
	end

	local function verify_restored(stage)
		local semantic_error = compare_semantic(original_semantic, semantic_state())
		local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), original_equipment)
		local metrics_ok, bad_metric, restored_value, baseline_value =
			metrics_equal(collect_metrics(), original_metrics, tolerance)
		if semantic_error or not eq_ok or not metrics_ok then
			fail_restore({
				reason = semantic_error
					or ((not eq_ok) and "RESTORE_EQUIPMENT_MISMATCH")
					or "CONTEXT_RESTORE_METRICS_MISMATCH",
				stage = stage, bad_slot = bad_slot, bad_metric = bad_metric,
				baseline_value = baseline_value, restored_value = restored_value,
			})
		end
	end

	if target_set ~= original_set then
		apply_weapon_set(target_set)
		recalc()
		frames.context_settle = frames.context_settle + 1
		if weapon_set_number() ~= target_set then
			local actual = weapon_set_number()
			pcall(restore_all)
			error({ code = "CALC_FAILED", message = "requested weapon context did not activate",
				details = { requested_weapon_set = target_set, actual_weapon_set = actual } })
		end
	end
	local active = weapon_set_context()

	-- Non-target slots must keep their item; a disturbed paired slot aborts the measurement.
	local function disturbed_slots()
		local current = physical_equipment_snapshot()
		local disturbed = {}
		for slot_name, raw in pairs(original_physical_equipment) do
			if slot_name ~= physical_slot and (current[slot_name] or "") ~= (raw or "") then
				disturbed[#disturbed + 1] = slot_name
			end
		end
		table.sort(disturbed)
		return disturbed
	end

	local outcome
	local ok, err = pcall(function()
		local baseline = read_effect_metrics(reference, {})
		if baseline.status ~= "MEASURED" then
			outcome = {
				status = baseline.status, reason = baseline.reason == "EFFECT_NOT_FOUND"
					and "NOT_VALID_IN_CONTEXT" or baseline.reason,
				baseline = baseline, candidate = nil, delta = nil,
			}
			return
		end
		local item_id, was_cached = set_item_physical(physical_slot, params.item_raw, nil)
		if item_id and not was_cached then
			created[#created + 1] = item_id
		end
		local disturbed_before = disturbed_slots()
		if #disturbed_before > 0 then
			outcome = {
				status = "UNAVAILABLE", reason = "NOT_VALID_IN_CONTEXT",
				baseline = baseline, candidate = nil, delta = nil,
				disturbed_slots = disturbed_before,
			}
			return
		end
		recalc()
		frames.candidate_settle = frames.candidate_settle + 1
		local disturbed_after = disturbed_slots()
		if #disturbed_after > 0 then
			outcome = {
				status = "UNAVAILABLE", reason = "NOT_VALID_IN_CONTEXT",
				baseline = baseline, candidate = nil, delta = nil,
				disturbed_slots = disturbed_after,
			}
			return
		end
		local candidate = read_effect_metrics(reference, {})
		if candidate.status ~= "MEASURED" then
			outcome = {
				status = "UNAVAILABLE", reason = "EFFECT_REMOVED_BY_CANDIDATE",
				baseline = baseline, candidate = candidate, delta = nil,
			}
			return
		end
		-- No pin_main_skill: both reads resolve the effect by semantic identity, not list position.
		outcome = {
			status = "MEASURED",
			baseline = baseline,
			candidate = candidate,
			delta = component_delta(baseline.output, candidate.output),
		}
	end)

	-- Restore even when the measurement failed.
	local restore_ok, restore_err = pcall(restore_all)
	if not restore_ok then
		fail_restore({ reason = "CONTEXT_RESTORE_EXCEPTION", stage = "restore", error = tostring(restore_err) })
	end
	verify_restored("final")

	if not ok then
		if type(err) == "table" and err.code then error(err) end
		error({ code = "ITEM_INCOMPATIBLE", message = tostring(err) })
	end

	outcome.context = active
	outcome.requested_weapon_set = target_set
	outcome.physical_target = {
		physical_pob_slot = physical_slot,
		weapon_set = target_set,
		opposite_slot = opposite_slot,
		opposite_set_unchanged = slot_item_raw_physical(opposite_slot) == original_opposite_raw,
	}
	outcome.frames = frames
	outcome.restore = {
		status = "OK", pass = true,
		main_effect_semantic_id = original_semantic.main_effect_semantic_id,
		stat_set_key = original_semantic.stat_set_key,
		part_key = original_semantic.part_key,
		stage_count = original_semantic.stage_count,
		calculation_mode = original_semantic.calculation_mode,
		weapon_set = original_set,
	}
	return outcome
end

local function component_indices_for_keys(keys)
	local indices = {}
	for _, key in ipairs(keys) do
		local matches = {}
		for index, group in ipairs(build.skillsTab.socketGroupList) do
			if group.enabled and group.slotEnabled ~= false and skill_key(group_identity(index, group)) == key then
				matches[#matches + 1] = index
			end
		end
		-- An ambiguous or removed group is not substituted with another one.
		if #matches == 1 then indices[#indices + 1] = matches[1] end
	end
	return indices
end

-- A transaction may cover several slots: reverts between slots are frame-free (structural check only), and
-- with params.defer_restore the final restore waits in STATE.pending until M.dispatch drains it.

-- baseline_overrides replace equipped items for the baseline measurement only; tx_finish always restores and
-- verifies against the true, un-overridden state.
local function tx_begin(params)
	local it = build.itemsTab
	-- Settle before trusting the current output as the baseline.
	recalc()
	local ctx = {
		tolerance = params.tolerance or 0.5,
		test_fault = params.test_fault,
		created = {},
		baseline_created = {},
		true_baseline_fp = M.fingerprint_components(),
		true_baseline_metrics = collect_metrics(),
		true_baseline_semantic = semantic_state(),
	}
	-- Raw node references: jewels that replace node data or masteries need the actual prior value restored.
	ctx.true_alloc_snapshot = {}
	ctx.true_granted_snapshot = {}
	ctx.true_alloc_modes = {}
	for id, node in pairs(build.spec.allocNodes or {}) do
		ctx.true_alloc_snapshot[id] = node
		ctx.true_alloc_modes[id] = node.allocMode
		ctx.true_granted_snapshot[id] = node.isGrantedPassive
	end
	ctx.true_hash_overrides_snapshot = {}
	for id, node in pairs(build.spec.hashOverrides or {}) do
		ctx.true_hash_overrides_snapshot[id] = node
	end
	ctx.true_mastery_snapshot = {}
	for id, effect in pairs(build.spec.masterySelections or {}) do
		ctx.true_mastery_snapshot[id] = effect
	end
	ctx.candidate_item_cache = {}
	ctx.snap = snapshot_skill_state()
	ctx.charms = snapshot_charm_state()
	hold_weapon_sets(true)
	hold_level(true)
	-- Every slot, jewel sockets included: equipping one item can unequip another.
	ctx.original_selection = {}
	for slot_name, slot in pairs(it.slots) do
		ctx.original_selection[slot_name] = slot.selItemId or 0
	end
	ctx.working_selection = {}
	for slot_name, item_id in pairs(ctx.original_selection) do
		ctx.working_selection[slot_name] = item_id
	end

	local overrides = params.baseline_overrides
	if type(overrides) == "table" and next(overrides) ~= nil then
		-- Overrides mutate the build; on failure roll back to the true selection before re-raising.
		local override_ok, override_err = pcall(function()
			for slot_name, raw in pairs(overrides) do
				if not it.slots[slot_name] then
					error({ code = "SLOT_INVALID", message = "unknown slot: " .. tostring(slot_name), details = { slot = slot_name } })
				end
				local item_id = set_item(slot_name, raw)
				if item_id then
					ctx.baseline_created[#ctx.baseline_created + 1] = item_id
					-- Key by the physical slot set_item wrote to; the logical name would corrupt the primary slot's restore.
					ctx.working_selection[active_weapon_slot(slot_name)] = item_id
				end
			end
		end)
		if not override_ok then
			hold_weapon_sets(false)
			hold_level(false)
			local cleanup_ok = pcall(function()
				for slot_name, item_id in pairs(ctx.original_selection) do
					local slot = it.slots[slot_name]
					if slot.selItemId ~= item_id then
						slot:SetSelItemId(item_id)
					end
				end
				for _, item_id in ipairs(ctx.baseline_created) do
					discard_item(item_id)
				end
				ctx.baseline_created = {}
				it:PopulateSlots()
			end)
			if not cleanup_ok then
				STATE.healthy = false
			end
			if type(override_err) == "table" and override_err.code then error(override_err) end
			error({ code = "ITEM_INCOMPATIBLE", message = tostring(override_err), details = { slots = overrides } })
		end
		recalc()
		ctx.baseline_fp = M.fingerprint_components()
		ctx.baseline_metrics = collect_metrics()
		ctx.baseline_semantic = semantic_state()
		ctx.baseline_overridden = true
	else
		ctx.baseline_fp = ctx.true_baseline_fp
		ctx.baseline_metrics = ctx.true_baseline_metrics
		ctx.baseline_semantic = ctx.true_baseline_semantic
		ctx.baseline_overridden = false
	end
	return ctx
end

local function tx_baseline_block(ctx)
	return {
		fingerprint = ctx.baseline_fp,
		metrics = ctx.baseline_metrics,
		equipment = ctx.baseline_fp.equipment,
		primary_skill = ctx.snap.main_identity,
		semantic = semantic_summary(ctx.baseline_semantic),
		overridden = ctx.baseline_overridden or false,
	}
end

-- SetSelItemId doesn't reallocate the passives an Intuitive-Leap-like jewel made reachable when it is put back,
-- so allocation, node overrides and masteries are repaired to the true baseline snapshot (DeleteItem in reverse).
local function repair_id_table(current, wanted_snapshot, on_add, on_remove)
	local changed = false
	for id, value in pairs(wanted_snapshot) do
		if current[id] == nil then
			on_add(id, value)
			changed = true
		end
	end
	for id in pairs(current) do
		if wanted_snapshot[id] == nil then
			on_remove(id)
			changed = true
		end
	end
	return changed
end

-- PoB only takes back a passive given by an item when it carries both marks. Quest nodes are free without being granted.
local function mark_granted(node, granted)
	node.isGrantedPassive = granted
	node.isFreeAllocate = granted
end

local function repair_tree_allocation(ctx)
	local spec = build.spec
	local changed = false
	if repair_id_table(
		spec.allocNodes or {},
		ctx.true_alloc_snapshot or {},
		function(id)
			local node = spec.nodes[id]
			if not node then return end
			node.alloc = true
			if ctx.true_granted_snapshot[id] then mark_granted(node, true) end
			spec.allocNodes[id] = node
		end,
		function(id)
			local node = spec.nodes[id]
			if node then node.alloc = false end
			if node and node.isGrantedPassive then mark_granted(node, nil) end
			spec.allocNodes[id] = nil
		end
	) then changed = true end
	-- PoB forgets the weapon set of a passive it takes out: back without it, the passive would count in both sets.
	for id, mode in pairs(ctx.true_alloc_modes or {}) do
		local node = spec.nodes[id]
		if node and node.allocMode ~= mode then
			node.allocMode = mode
			changed = true
		end
	end
	-- Removing the jewel doesn't undo ReplaceNode; re-apply it as PoB's load path does.
	if repair_id_table(
		spec.hashOverrides or {},
		ctx.true_hash_overrides_snapshot or {},
		function(id, node)
			spec.hashOverrides[id] = node
			if spec.nodes[id] and spec.ReplaceNode then spec:ReplaceNode(spec.nodes[id], node) end
		end,
		function(id) spec.hashOverrides[id] = nil end
	) then changed = true end
	if repair_id_table(
		spec.masterySelections or {},
		ctx.true_mastery_snapshot or {},
		function(id, effect) spec.masterySelections[id] = effect end,
		function(id) spec.masterySelections[id] = nil end
	) then changed = true end
	-- alternateClassStart jewels still leave a small Life drift; BuildAllDependsAndPaths was tried and didn't help.
	return changed
end

-- Revert to the working selection (override items kept) without recalculating; used between slots.
local function tx_revert(ctx)
	local it = build.itemsTab
	it.activeItemSet.charmLimit = ctx.charms.limit
	for slot_name, item_id in pairs(ctx.working_selection) do
		local slot = it.slots[slot_name]
		if slot.selItemId ~= item_id then
			slot:SetSelItemId(item_id)
		end
	end
	-- Drop candidates before PopulateSlots: a malformed one would break slot population.
	for _, item_id in ipairs(ctx.created) do
		discard_item(item_id)
	end
	ctx.created = {}
	it:PopulateSlots()
	restore_charm_state(ctx.charms)
	restore_skill_state(ctx.snap)
	repair_tree_allocation(ctx)
end

-- Final revert: always the true items, discarding candidate and override items.
local function tx_revert_final(ctx)
	local it = build.itemsTab
	it.activeItemSet.charmLimit = ctx.charms.limit
	for slot_name, item_id in pairs(ctx.original_selection) do
		local slot = it.slots[slot_name]
		if slot.selItemId ~= item_id then
			slot:SetSelItemId(item_id)
		end
	end
	for _, item_id in ipairs(ctx.created) do
		discard_item(item_id)
	end
	for _, item_id in ipairs(ctx.baseline_created) do
		discard_item(item_id)
	end
	ctx.created = {}
	ctx.baseline_created = {}
	it:PopulateSlots()
	restore_charm_state(ctx.charms)
	restore_skill_state(ctx.snap)
	repair_tree_allocation(ctx)
end

-- Frame-free check between slots; calc-derived fields are verified by tx_finish after its recalc.
local function tx_assert_reverted_structural(ctx, next_slot)
	local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), ctx.baseline_fp.equipment)
	local reason
	if not eq_ok then
		reason = "RESTORE_EQUIPMENT_MISMATCH"
	else
		reason = compare_semantic_structural(ctx.baseline_semantic, semantic_state())
	end
	if reason then
		STATE.healthy = false
		error({
			code = "RESTORE_FAILED",
			message = "inter-slot revert does not match baseline (" .. reason .. ")",
			details = { reason = reason, equipment_match = eq_ok, bad_slot = bad_slot, next_slot = next_slot },
		})
	end
end

-- Recalculating check for jewel batches: a Timeless jewel can change tree-granted groups the structural check misreads.
local function tx_assert_reverted_full(ctx, next_slot)
	recalc()
	local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), ctx.baseline_fp.equipment)
	local reason, bad_metric, bad_a, bad_b
	if not eq_ok then
		reason = "RESTORE_EQUIPMENT_MISMATCH"
	else
		reason = compare_semantic(ctx.baseline_semantic, semantic_state())
	end
	if not reason then
		local metric_ok
		-- a=restored, b=baseline.
		metric_ok, bad_metric, bad_a, bad_b = metrics_equal(collect_metrics(), ctx.baseline_metrics, ctx.tolerance)
		if not metric_ok then
			reason = "RESTORE_METRICS_MISMATCH"
		end
	end
	if reason then
		STATE.healthy = false
		error({
			code = "RESTORE_FAILED",
			message = "inter-slot revert does not match baseline (" .. reason .. ")",
			details = {
				reason = reason, equipment_match = eq_ok, bad_slot = bad_slot, next_slot = next_slot,
				bad_metric = bad_metric, baseline_value = bad_b, restored_value = bad_a,
			},
		})
	end
end

-- Cheap check first, recalc only on suspicion: extra recalcs drift stage/stacking skills into false failures.
local function tx_assert_reverted_jewel_batch(ctx, next_slot)
	local eq_ok, bad_slot = equipment_equal(equipment_snapshot(), ctx.baseline_fp.equipment)
	if eq_ok then
		local structural_reason = compare_semantic_structural(ctx.baseline_semantic, semantic_state())
		if not structural_reason then
			return
		end
	end
	tx_assert_reverted_full(ctx, next_slot)
end

-- Measure the baseline with `changes` applied (one recalc). in_batch lets native discovery skip its restore recalc.
local function tx_measure(ctx, changes, params, in_batch)
	local candidate = {}
	local t = perf_now()
	for _, change in ipairs(changes) do
		local item_id, was_cached = set_item(change.slot, change.raw, ctx.candidate_item_cache)
		if item_id and not was_cached then
			ctx.created[#ctx.created + 1] = item_id
		end
		if item_id then carry_granted_groups(active_weapon_slot(change.slot), build.itemsTab.items[item_id]) end
	end
	perf_add("candidate_set_item_ms", t)
	t = perf_now()
	recalc()
	perf_add("candidate_recalc_ms", t)
	t = perf_now()
	local skill, repinned, changed = pin_main_skill(ctx.snap.main_identity)
	perf_add("candidate_pin_skill_ms", t)
	t = perf_now()
	candidate.primary_skill = skill
	candidate.primary_skill_repinned = repinned
	candidate.primary_skill_changed = changed
	candidate.metrics = collect_metrics()
	candidate.fingerprint = M.fingerprint_components()
	candidate.semantic = semantic_summary(semantic_state())
	perf_add("candidate_read_ms", t)
	if type(params.component_keys) == "table" and #params.component_keys > 0 then
		-- Native discovery runs after the candidate was captured, so it can't change this slot's result. In a batch its
		-- trailing recalc is skipped: the next step never reads stale calc-derived state.
		local cache_opts = skill_report_opts_from_params(params)
		if in_batch then
			candidate.component_report = skill_report(component_indices_for_keys(params.component_keys), true, cache_opts)
			if PERF.on and PERF.native_calls then
				PERF.native_calls[#PERF.native_calls].slot = changes[1] and changes[1].slot or nil
			end
		else
			candidate.component_report = skill_report(component_indices_for_keys(params.component_keys), false, cache_opts)
			if PERF.on and PERF.native_calls then
				PERF.native_calls[#PERF.native_calls].slot = changes[1] and changes[1].slot or nil
			end
			local unchanged = metrics_equal(collect_metrics(), candidate.metrics, ctx.tolerance)
			if not unchanged then
				error({ code = "CALC_FAILED", message = "component report changed selected candidate output" })
			end
		end
	end
	return candidate
end

-- Restore the true baseline and verify equipment, semantic state and metrics; RESTORE_FAILED otherwise.
local function tx_finish(ctx)
	local t_restore = perf_now()
	local restore_ok, restore_err = pcall(function()
		tx_revert_final(ctx)
		hold_weapon_sets(false)
		if ctx.test_fault == "corrupt_restore" then
			-- Test hook: simulate a restore that lands on another skill.
			build.mainSocketGroup = (ctx.snap.main_index % #ctx.snap.list) + 1
		end
		perf_add("restore_apply_ms", t_restore)
		local t = perf_now()
		recalc()
		perf_add("restore_recalc_ms", t)
	end)
	hold_level(false)
	if not restore_ok then
		STATE.healthy = false
		error({ code = "RESTORE_FAILED", message = tostring(restore_err), details = { reason = "RESTORE_EXCEPTION" } })
	end

	local t_verify = perf_now()
	local restored_metrics = collect_metrics()
	local restored_fp = M.fingerprint_components()
	local restored_semantic = semantic_state()
	local reason, bad_metric, bad_a, bad_b
	local eq_ok, bad_slot = equipment_equal(restored_fp.equipment, ctx.true_baseline_fp.equipment)
	if not eq_ok then
		reason = "RESTORE_EQUIPMENT_MISMATCH"
	else
		reason = compare_semantic(ctx.true_baseline_semantic, restored_semantic)
	end
	if not reason then
		local metric_ok
		metric_ok, bad_metric, bad_a, bad_b = metrics_equal(restored_metrics, ctx.true_baseline_metrics, ctx.tolerance)
		if not metric_ok then
			reason = "RESTORE_METRICS_MISMATCH"
		end
	end
	if reason then
		STATE.healthy = false
		error({
			code = "RESTORE_FAILED",
			message = "restored state does not match baseline (" .. reason .. ")",
			details = {
				reason = reason,
				equipment_match = eq_ok,
				bad_slot = bad_slot,
				bad_metric = bad_metric,
				-- metrics_equal returns a=restored, b=baseline.
				baseline_value = bad_b,
				restored_value = bad_a,
				baseline = semantic_summary(ctx.true_baseline_semantic),
				restored = semantic_summary(restored_semantic),
			},
		})
	end
	perf_add("verify_ms", t_verify)
	return {
		fingerprint = restored_fp,
		metrics = restored_metrics,
		equipment = restored_fp.equipment,
		primary_skill = main_skill_identity(),
		semantic = semantic_summary(restored_semantic),
		restore_ok = true,
	}
end

local function perf_payload_now(t_perf)
	if not PERF.on then return nil end
	PERF.marks.total_ms = perf_now() - t_perf
	PERF.marks.recalc_frames = PERF.frames
	PERF.marks.frame_ms = PERF.frame_ms
	PERF.marks.frame_why = PERF.frame_why
	PERF.marks.native_calls = PERF.native_calls
	local payload = PERF.marks
	PERF.on = false
	PERF.native_calls = nil
	return payload
end

local function run_equipment_transaction(changes, params)
	params = params or {}
	PERF.on = params.perf and true or false
	if PERF.on then perf_begin() end
	local t_perf = perf_now()
	local it = build.itemsTab
	for _, change in ipairs(changes) do
		if not it.slots[change.slot] then
			error({ code = "SLOT_INVALID", message = "unknown slot: " .. tostring(change.slot), details = { slot = change.slot } })
		end
	end

	local ctx = tx_begin(params)
	perf_add("baseline_read_ms", t_perf)

	local candidate
	local ok, err = pcall(function()
		candidate = tx_measure(ctx, changes, params)
	end)

	-- Restore even when the measurement failed.
	local restored = tx_finish(ctx)

	if not ok then
		if type(err) == "table" and err.code then error(err) end
		error({ code = "ITEM_INCOMPATIBLE", message = tostring(err), details = { changes = changes } })
	end

	return {
		perf = perf_payload_now(t_perf),
		baseline = tx_baseline_block(ctx),
		candidate = candidate,
		restored = restored,
		restore = { status = "OK" },
	}
end

-- Every compatible slot in one transaction: one baseline, N candidate frames, one restore.
local function run_item_slot_evaluation(slots, item_raw, params)
	params = params or {}
	PERF.on = params.perf and true or false
	if PERF.on then perf_begin() end
	local t_perf = perf_now()
	local it = build.itemsTab
	if type(slots) ~= "table" or #slots == 0 then
		error({ code = "SLOT_INVALID", message = "at least one slot is required" })
	end
	for _, slot in ipairs(slots) do
		if it.slots[slot] == nil then
			error({ code = "SLOT_INVALID", message = "slot not present in build", details = { slot = slot } })
		end
	end

	-- Baseline item summaries must be read before anything is mutated.
	local slot_items = {}
	for _, slot in ipairs(slots) do
		slot_items[slot] = slot_item_summary(slot)
	end

	-- Jewel batches need the recalculating inter-slot check; a batch is never mixed.
	local is_jewel_batch = false
	for _, slot in ipairs(slots) do
		if is_jewel_socket_slot_name(slot) then
			is_jewel_batch = true
			break
		end
	end

	local ctx = tx_begin(params)
	perf_add("baseline_read_ms", t_perf)

	local measured = {}
	for index, slot in ipairs(slots) do
		if index > 1 then
			local reverted, revert_err = pcall(tx_revert, ctx)
			if not reverted then
				STATE.healthy = false
				error({
					code = "RESTORE_FAILED",
					message = tostring(revert_err),
					details = { reason = "REVERT_EXCEPTION", next_slot = slot },
				})
			end
			if is_jewel_batch then
				tx_assert_reverted_jewel_batch(ctx, slot)
			else
				tx_assert_reverted_structural(ctx, slot)
			end
		end
		-- Native discovery skips its trailing recalc for every slot (jewel batches too: their fallback check recalcs first).
		local ok, result = pcall(tx_measure, ctx, { { slot = slot, raw = item_raw } }, params, true)
		if ok then
			local candidate = result
			candidate.equipment = candidate.fingerprint.equipment
			candidate.item_present = normalize_raw(candidate.equipment[slot]) == normalize_raw(item_raw)
			measured[#measured + 1] = { slot = slot, candidate = candidate, slot_item = slot_items[slot] }
		else
			-- A failed slot is reported, but RESTORE_FAILED stops the whole transaction.
			if type(result) == "table" and result.code == "RESTORE_FAILED" then
				error(result)
			end
			local code = (type(result) == "table" and result.code) or "SLOT_EVALUATION_FAILED"
			local message = (type(result) == "table" and result.message) or tostring(result)
			measured[#measured + 1] = {
				slot = slot,
				slot_item = slot_items[slot],
				error = { code = code, message = message, details = (type(result) == "table" and result.details) or nil },
			}
		end
	end

	if params.defer_restore then
		STATE.pending = ctx
		return {
			perf = perf_payload_now(t_perf),
			context = STATE.context,
			baseline = tx_baseline_block(ctx),
			true_baseline = { fingerprint = ctx.true_baseline_fp, metrics = ctx.true_baseline_metrics },
			slots = measured,
			restore = { status = "DEFERRED" },
		}
	end

	local restored = tx_finish(ctx)
	return {
		perf = perf_payload_now(t_perf),
		context = STATE.context,
		baseline = tx_baseline_block(ctx),
		true_baseline = { fingerprint = ctx.true_baseline_fp, metrics = ctx.true_baseline_metrics },
		slots = measured,
		restored = restored,
		restore = { status = "OK" },
	}
end

-- Several variants of one item for the same slots in one transaction; never deferred.
local function run_item_variant_evaluation(slots, item_raws, params)
	params = params or {}
	PERF.on = params.perf and true or false
	if PERF.on then perf_begin() end
	local t_perf = perf_now()
	local it = build.itemsTab
	if type(slots) ~= "table" or #slots == 0 then
		error({ code = "SLOT_INVALID", message = "at least one slot is required" })
	end
	if type(item_raws) ~= "table" or #item_raws == 0 then
		error({ code = "ITEM_PARSE_FAILED", message = "at least one item_raw is required" })
	end
	for _, slot in ipairs(slots) do
		if it.slots[slot] == nil then
			error({ code = "SLOT_INVALID", message = "slot not present in build", details = { slot = slot } })
		end
		if is_jewel_socket_slot_name(slot) then
			error({ code = "SLOT_INVALID", message = "variant batches do not support jewel sockets", details = { slot = slot } })
		end
	end
	local slot_items = {}
	for _, slot in ipairs(slots) do
		slot_items[slot] = slot_item_summary(slot)
	end

	local ctx = tx_begin(params)
	perf_add("baseline_read_ms", t_perf)

	local variants = {}
	local first = true
	for variant_index, item_raw in ipairs(item_raws) do
		local measured = {}
		for _, slot in ipairs(slots) do
			if not first then
				local reverted, revert_err = pcall(tx_revert, ctx)
				if not reverted then
					STATE.healthy = false
					error({
						code = "RESTORE_FAILED",
						message = tostring(revert_err),
						details = { reason = "REVERT_EXCEPTION", next_slot = slot, variant = variant_index },
					})
				end
				tx_assert_reverted_structural(ctx, slot)
			end
			first = false
			local ok, result = pcall(tx_measure, ctx, { { slot = slot, raw = item_raw } }, params, true)
			if ok then
				local candidate = result
				candidate.equipment = candidate.fingerprint.equipment
				candidate.item_present = normalize_raw(candidate.equipment[slot]) == normalize_raw(item_raw)
				measured[#measured + 1] = { slot = slot, candidate = candidate, slot_item = slot_items[slot] }
			else
				if type(result) == "table" and result.code == "RESTORE_FAILED" then
					error(result)
				end
				local code = (type(result) == "table" and result.code) or "SLOT_EVALUATION_FAILED"
				local message = (type(result) == "table" and result.message) or tostring(result)
				measured[#measured + 1] = {
					slot = slot,
					slot_item = slot_items[slot],
					error = { code = code, message = message, details = (type(result) == "table" and result.details) or nil },
				}
			end
		end
		variants[#variants + 1] = { item_raw = item_raw, slots = measured }
	end

	local restored = tx_finish(ctx)
	return {
		perf = perf_payload_now(t_perf),
		context = STATE.context,
		baseline = tx_baseline_block(ctx),
		true_baseline = { fingerprint = ctx.true_baseline_fp, metrics = ctx.true_baseline_metrics },
		variants = variants,
		restored = restored,
		restore = { status = "OK" },
	}
end

local function evaluate_tree_path(params)
	local spec = build.spec
	local target_id = tonumber(params.target_id or (params.node_ids and params.node_ids[#params.node_ids]))
	local provided = params.node_ids
	local status = "VALID"
	local path_ids = {}
	local undo = spec:CreateUndoState()
	-- Tree nodes can grant skills ("Tree:<node>" groups) just like items do.
	local skill_snapshot = snapshot_skill_state()
	local baseline_fp = M.fingerprint_components()
	local baseline_metrics = collect_metrics()
	local mutated = false
	local candidate_metrics = nil
	local candidate_fp = nil

	local function restore()
		spec:RestoreUndoState(undo)
		restore_skill_state(skill_snapshot)
		recalc()
	end

	local function fail_restore(err)
		STATE.healthy = false
		error({
			code = "RESTORE_FAILED",
			message = tostring(err or "tree restore failed"),
			details = { target_id = target_id },
		})
	end

	local ok, err = pcall(function()
		if not target_id then
			status = "INVALID_NODE"
			return
		end
		local target = spec.nodes[target_id]
		if not target then
			status = "INVALID_NODE"
			return
		end
		local _product, support = classify_node(target)
		if support == "UNSUPPORTED_SPECIAL_NODE" then
			status = "UNSUPPORTED_SPECIAL_NODE"
			path_ids = { target_id }
			return
		end
		if target.alloc then
			status = "ALREADY_ALLOCATED"
			path_ids = {}
			return
		end
		local path_nodes
		if provided and #provided > 0 then
			local converted = ids_to_nodes(provided)
			if not converted then
				status = "INVALID_NODE"
				return
			end
			path_nodes = converted
		else
			path_nodes = spec:GetAllocationPath(target, spec.allocMode or 0) or target.path
		end
		if not path_nodes or #path_nodes == 0 then
			status = "UNREACHABLE"
			return
		end
		for _, n in ipairs(path_nodes) do
			if not n.alloc then
				path_ids[#path_ids + 1] = n.id
			end
		end
		if #path_ids == 0 then
			status = "ALREADY_ALLOCATED"
			return
		end
		if not target.path then
			target.path = path_nodes
		end
		mutated = true
		spec:AllocNode(target, path_nodes)
		recalc()
		candidate_metrics = collect_metrics()
		candidate_fp = M.fingerprint_components()
	end)

	if not ok then
		local restored, restore_err = pcall(restore)
		if not restored then
			fail_restore(restore_err)
		end
		local restored_metrics = collect_metrics()
		local metric_ok = metrics_equal(restored_metrics, baseline_metrics, params.tolerance or 0.5)
		if not metric_ok then
			STATE.healthy = false
			error({
				code = "RESTORE_FAILED",
				message = "restored metrics do not match baseline after tree error",
				details = { target_id = target_id },
			})
		end
		if type(err) == "table" and err.code then
			error(err)
		end
		error({ code = "CALC_FAILED", message = tostring(err), details = { target_id = target_id } })
	end

	local restored, restore_err = pcall(restore)
	if not restored then
		fail_restore(restore_err)
	end
	local restored_metrics = collect_metrics()
	local restored_fp = M.fingerprint_components()
	local eq_ok = equipment_equal(restored_fp.equipment, baseline_fp.equipment)
	local metric_ok, bad_key, bad_a, bad_b = metrics_equal(restored_metrics, baseline_metrics, params.tolerance or 0.5)
	local tree_ok = true
	local bnodes = baseline_fp.tree_nodes or {}
	local rnodes = restored_fp.tree_nodes or {}
	if #bnodes ~= #rnodes then
		tree_ok = false
	else
		for i = 1, #bnodes do
			if bnodes[i] ~= rnodes[i] then
				tree_ok = false
				break
			end
		end
	end
	local restore_ok = eq_ok and metric_ok and tree_ok
	if not restore_ok then
		STATE.healthy = false
		error({
			code = "RESTORE_FAILED",
			message = "restored tree state does not match baseline",
			details = {
				equipment_match = eq_ok,
				metric_match = metric_ok,
				tree_match = tree_ok,
				bad_metric = bad_key,
				baseline_value = bad_a,
				restored_value = bad_b,
				target_id = target_id,
				mutated = mutated,
			},
		})
	end

	return {
		status = status,
		target_id = target_id,
		path = path_ids,
		cost = #path_ids,
		context = STATE.context,
		baseline = {
			fingerprint = baseline_fp,
			metrics = baseline_metrics,
			equipment = baseline_fp.equipment,
		},
		candidate = {
			fingerprint = candidate_fp or baseline_fp,
			metrics = candidate_metrics or baseline_metrics,
			equipment = (candidate_fp and candidate_fp.equipment) or baseline_fp.equipment,
		},
		restored = {
			fingerprint = restored_fp,
			metrics = restored_metrics,
			equipment = restored_fp.equipment,
			restore_ok = restore_ok,
		},
	}
end

-- Item text goes through PoB's own paste filter: it only reads "— 20% Increased" (quality, magnitudes) with a plain hyphen.
local function clean_item_texts(params)
	if type(params.item_raw) == "string" then params.item_raw = sanitiseText(params.item_raw) end
	if type(params.item_raws) == "table" then
		for i, raw in ipairs(params.item_raws) do params.item_raws[i] = sanitiseText(raw) end
	end
	for _, list in ipairs({ params.equipment or false, params.replacements or false }) do
		for _, entry in ipairs(list or {}) do
			if type(entry) == "table" and type(entry.item_raw) == "string" then entry.item_raw = sanitiseText(entry.item_raw) end
		end
	end
end

function M.dispatch(req)
	local method = req.method
	local params = req.params or {}
	clean_item_texts(params)
	-- Timing off per request, so a failed transaction can't keep collecting.
	PERF.on = false

	-- Drain a deferred restore before anything reads or mutates the build. load_build only reverts the items
	-- (frame-free) and clears STATE.revision to force a re-parse.
	if STATE.pending and method ~= "finalize_transaction" and method ~= "shutdown" then
		local ctx = STATE.pending
		STATE.pending = nil
		if method == "load_build" then
			pcall(tx_revert_final, ctx)
			STATE.revision = nil
		else
			tx_finish(ctx)
		end
	end

	if method == "ping" then
		return { pong = true, healthy = STATE.healthy, loaded = STATE.loaded }
	end

	if method == "describe_gem_effects" then
		return { gems = describe_gem_effects() }
	end

	if method == "engine_info" then
		return {
			loaded = STATE.loaded,
			healthy = STATE.healthy,
			build_path = STATE.build_path,
			context = STATE.context,
			slots = STATE.loaded and slot_names() or {},
		}
	end

	if method == "shutdown" then
		return { shutting_down = true }
	end

	-- Placed before the loaded/healthy guards: it finishes work already begun.
	if method == "finalize_transaction" then
		local ctx = STATE.pending
		if not ctx then
			return { status = "IDLE" }
		end
		STATE.pending = nil
		local restored = tx_finish(ctx)
		return { status = "OK", restored = restored, restore = { status = "OK" } }
	end

	if method == "unload_build" then
		STATE.pending = nil
		STATE.loaded = false
		STATE.build_path = nil
		STATE.revision = nil
		STATE.healthy = true
		return { unloaded = true }
	end

	if method == "load_build" then
		local path = params.path
		if not path then
			error({ code = "BUILD_NOT_FOUND", message = "path is required" })
		end
		local requested_context = params.context or STATE.context
		local requested_revision = params.revision
		-- Reuse only for the same path and bytes, and never after a failed restore.
		if STATE.loaded and STATE.healthy and STATE.build_path == path and requested_revision ~= nil and STATE.revision == requested_revision then
			if requested_context ~= STATE.context then
				STATE.context = requested_context
				apply_context()
				recalc()
			end
			STATE.active_loadout = active_loadout_name()
			STATE.active_item_set_id = build.itemsTab.activeItemSetId
			return {
				build = build_info(),
				fingerprint = M.fingerprint_components(),
				metrics = collect_metrics(),
				equipment = M.get_equipment(),
				reloaded = false,
				revision = STATE.revision,
			}
		end
		-- xml_path: snapshot of the exact bytes the caller hashed.
		local xml = read_file(params.xml_path or path)
		take_pob_error()
		local ok, err = pcall(function()
			loadBuildFromXML(xml, path)
			runCallback("OnFrame")
			local message = take_pob_error()
			if message then error(message) end
		end)
		if not ok then
			-- The previous build may be half-replaced: never reuse it.
			STATE.loaded = false
			STATE.healthy = false
			STATE.build_path = nil
			STATE.revision = nil
			error({ code = "BUILD_PARSE_FAILED", message = tostring(err), details = { path = path } })
		end
		STATE.loaded = true
		STATE.healthy = true
		STATE.build_path = path
		STATE.weapon_set = nil
		STATE.choice = nil
		STATE.auto_level = nil
		STATE.revision = requested_revision
		STATE.context = requested_context
		remember_penalties()
		apply_context()
		recalc()
		settle_main_effect()
		STATE.active_loadout = active_loadout_name()
		STATE.active_item_set_id = build.itemsTab.activeItemSetId
		return {
			build = build_info(),
			fingerprint = M.fingerprint_components(),
			metrics = collect_metrics(),
			equipment = M.get_equipment(),
			reloaded = true,
			revision = STATE.revision,
		}
	end

	if not STATE.loaded then
		error({ code = "NO_BUILD_LOADED", message = "load_build must be called first" })
	end
	if not STATE.healthy then
		error({ code = "WORKER_UNHEALTHY", message = "worker session is unhealthy; reload build" })
	end

	if method == "set_context" then
		local ctx = params.context or "MAP"
		if not CONTEXTS[ctx] then
			error({ code = "CALC_FAILED", message = "unknown context: " .. tostring(ctx) })
		end
		STATE.context = ctx
		apply_context()
		recalc()
		return { context = ctx, metrics = collect_metrics() }
	end

	if method == "get_build_info" then
		return { build = build_info(), fingerprint = M.fingerprint_components(), metrics = collect_metrics() }
	end

	if method == "list_loadouts" then
		return list_loadouts()
	end

	if method == "list_item_sets" then
		return list_item_sets()
	end

	if method == "set_active_loadout" then
		return set_active_loadout(params.name, params.force)
	end

	if method == "set_active_item_set" then
		return set_active_item_set(params.item_set_id, params.force)
	end

	if method == "list_tree_sets" then
		return list_tree_sets()
	end

	if method == "set_active_tree_set" then
		return set_active_tree_set(params.tree_set_id)
	end

	if method == "set_main_skill" then
		return M.set_main_skill(tostring(params.id or ""))
	end

	if method == "measure_skills" then
		return M.measure_skills()
	end

	if method == "get_equipment" then
		return { equipment = M.get_equipment(), slots = slot_names() }
	end

	if method == "list_calculable_effects" then
		local target = check_weapon_set_param(params.weapon_set)
		if target ~= nil then
			return list_effects_in_weapon_context(params.indices, params.max_effects, target, {
				force_cache_miss = params.force_cache_miss and true or nil,
				malformed_cache = params.malformed_cache and true or nil,
			})
		end
		return effect_catalog(params.indices, params.max_effects, {
			force_cache_miss = params.force_cache_miss and true or nil,
			malformed_cache = params.malformed_cache and true or nil,
		})
	end

	if method == "read_effect_metrics" then
		local target = check_weapon_set_param(params.weapon_set)
		if target ~= nil then
			return read_effect_in_weapon_context(params.reference, target, {
				force_cache_miss = params.force_cache_miss and true or nil,
				malformed_cache = params.malformed_cache and true or nil,
				malformed_fallback = params.malformed_fallback and true or nil,
			})
		end
		return read_effect_metrics(params.reference, {
			force_cache_miss = params.force_cache_miss and true or nil,
			malformed_cache = params.malformed_cache and true or nil,
			malformed_fallback = params.malformed_fallback and true or nil,
		})
	end

	if method == "evaluate_effect_candidate" then
		return evaluate_effect_candidate_in_context(params)
	end

	if method == "get_weapon_set_context" then
		local ctx = weapon_set_context()
		local equipment = {}
		for _, slot_name in ipairs({ "Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap" }) do
			equipment[slot_name] = slot_item_raw_physical(slot_name) or ""
		end
		ctx.physical_weapons = equipment
		ctx.fingerprint = M.fingerprint_components()
		return ctx
	end

	if method == "get_skill_report" then
		PERF.on = params.perf and true or false
		if PERF.on then perf_begin() end
		local t_perf = perf_now()
		local report = skill_report(params.indices, false, skill_report_opts_from_params(params))
		report.perf = perf_payload_now(t_perf)
		return report
	end

	-- Diagnostic: exposes both semantic comparators as pure functions for tests.
	if method == "debug_compare_semantic" then
		return {
			structural = compare_semantic_structural(params.a, params.b),
			full = compare_semantic(params.a, params.b),
		}
	end
	if method == "get_composition_audit" then
		return composition_audit()
	end

	if method == "get_metrics" then
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
			recalc()
		end
		return { context = STATE.context, raw = collect_metrics(), fingerprint = M.fingerprint_components() }
	end

	if method == "apply_live_equipment" then
		-- The main skill must follow its identity when PoB re-appends item-granted groups.
		local main_identity = main_skill_identity()
		local equipment = params.equipment or {}
		for _, entry in ipairs(equipment) do
			local slot = entry.slot
			local raw = entry.item_raw
			if slot and raw and raw ~= "" then
				set_item(slot, raw)
			end
		end
		recalc()
		pin_main_skill(main_identity)
		return {
			applied = true,
			equipment = M.get_equipment(),
			fingerprint = M.fingerprint_components(),
			metrics = collect_metrics(),
		}
	end

	if method == "parse_item" then
		local item_raw = params.item_raw
		if not item_raw then
			error({ code = "ITEM_PARSE_FAILED", message = "item_raw is required" })
		end
		local item = parse_item_object(item_raw)
		local summary = item_summary(item)
		local slot_resolution = STATE.loaded and resolve_compatible_slots_for_item(item) or nil
		return {
			parse_ok = true,
			identity = {
				name = summary.name,
				base_name = summary.base_name,
				rarity = summary.rarity,
				type = summary.type,
				sub_type = summary.sub_type,
			},
			category = summary.type,
			display_name = summary.name ~= "?" and summary.name or summary.base_name,
			valid_slot_families = { summary.primary_slot },
			primary_slot = summary.primary_slot,
			item = summary,
			compatible_slots = slot_resolution and slot_resolution.compatible_slots or {},
			weapon_layout = slot_resolution and slot_resolution.weapon_layout or nil,
			weapon_layout_reason = slot_resolution and slot_resolution.weapon_layout_reason or nil,
			allocated_jewel_socket_count = slot_resolution and slot_resolution.allocated_jewel_socket_count or nil,
			excluded_connectivity_risky_socket_count = slot_resolution and slot_resolution.excluded_connectivity_risky_socket_count or nil,
		}
	end

	if method == "resolve_compatible_slots" then
		local item_raw = params.item_raw
		if not item_raw then
			error({ code = "ITEM_PARSE_FAILED", message = "item_raw is required" })
		end
		local item = parse_item_object(item_raw)
		local resolution = resolve_compatible_slots_for_item(item)
		return {
			item = item_summary(item),
			compatible_slots = resolution.compatible_slots,
			weapon_layout = resolution.weapon_layout,
			weapon_layout_reason = resolution.weapon_layout_reason,
			allocated_jewel_socket_count = resolution.allocated_jewel_socket_count,
			excluded_connectivity_risky_socket_count = resolution.excluded_connectivity_risky_socket_count,
		}
	end

	if method == "evaluate_gear_plan" then
		local replacements = params.replacements or {}
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
		end

		local changes = {}
		for _, entry in ipairs(replacements) do
			if entry.slot and entry.item_raw and entry.item_raw ~= "" then
				changes[#changes + 1] = { slot = entry.slot, raw = entry.item_raw }
			end
		end
		local tx = run_equipment_transaction(changes, params)
		local final = tx.candidate
		final.equipment = final.fingerprint.equipment
		return {
			context = STATE.context,
			baseline = tx.baseline,
			final = final,
			restored = tx.restored,
			restore = {
				equipment_match = true,
				fingerprint_match = true,
				metrics_match = true,
				pass = true,
			},
			restore_status = tx.restore,
		}
	end

	if method == "evaluate_item_slots" then
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
		end
		if not params.item_raw then error({ code = "ITEM_PARSE_FAILED", message = "item_raw is required" }) end
		return run_item_slot_evaluation(params.slots, params.item_raw, params)
	end

	if method == "evaluate_item_variants" then
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
		end
		return run_item_variant_evaluation(params.slots, params.item_raws, params)
	end

	if method == "evaluate_candidate" then
		local slot = params.slot
		local item_raw = params.item_raw
		if not slot then error({ code = "SLOT_INVALID", message = "slot is required" }) end
		if not item_raw then error({ code = "ITEM_PARSE_FAILED", message = "item_raw is required" }) end
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
		end

		if build.itemsTab.slots[slot] == nil then
			error({ code = "SLOT_INVALID", message = "slot not present in build", details = { slot = slot } })
		end
		local slot_item = slot_item_summary(slot)
		local tx = run_equipment_transaction({ { slot = slot, raw = item_raw } }, params)
		local candidate = tx.candidate
		candidate.equipment = candidate.fingerprint.equipment
		candidate.item_present = normalize_raw(candidate.equipment[slot]) == normalize_raw(item_raw)
		tx.baseline.slot_item = slot_item
		return {
			slot = slot,
			context = STATE.context,
			perf = tx.perf,
			baseline = tx.baseline,
			candidate = candidate,
			restored = tx.restored,
			restore_status = tx.restore,
		}
	end

	if method == "evaluate_slot_cleared" then
		local slot = params.slot
		if not slot then error({ code = "SLOT_INVALID", message = "slot is required" }) end
		if params.context and params.context ~= STATE.context then
			STATE.context = params.context
			apply_context()
		end

		if build.itemsTab.slots[slot] == nil or M.fingerprint_components().equipment[slot] == nil then
			error({ code = "SLOT_INVALID", message = "slot not present in build", details = { slot = slot } })
		end
		local slot_item = slot_item_summary(slot)
		local tx = run_equipment_transaction({ { slot = slot, raw = nil } }, params)
		local cleared = tx.candidate
		cleared.equipment = cleared.fingerprint.equipment
		tx.baseline.slot_item = slot_item
		return {
			slot = slot,
			context = STATE.context,
			baseline = tx.baseline,
			cleared = cleared,
			restored = tx.restored,
			restore = {
				equipment_match = true,
				fingerprint_match = true,
				metrics_match = true,
				pass = true,
			},
			restore_status = tx.restore,
		}
	end

	if method == "get_tree_snapshot" then
		return collect_tree_snapshot()
	end

	-- Read-only PoB data for item-base transforms; the transform itself happens in Python.
	if method == "get_item_transform_mods" then
		local prefix = tostring(params.prefix or "HandWraps")
		local tables = { "Item", "Desecrated", "Exclusive" }
		local function mod_lines(mod)
			local lines = {}
			for index, line in ipairs(mod) do
				lines[index] = line
			end
			return lines
		end
		-- Source ids may carry extra trailing underscores (EnergyShieldRechargeRate5______).
		local by_stripped = {}
		for _, table_name in ipairs(tables) do
			for id in pairs(data.itemMods[table_name] or {}) do
				local stripped = id:gsub("_+$", "")
				if stripped ~= id then
					local entry = by_stripped[stripped]
					if not entry or #id < #entry.id then
						by_stripped[stripped] = { id = id, table_name = table_name }
					end
				end
			end
		end
		local out = {}
		-- Unique modifier targets live in the Exclusive table.
		for _, target_table in ipairs({ "Item", "Exclusive" }) do
		for target_id, target in pairs(data.itemMods[target_table] or {}) do
			if target_id:sub(1, #prefix) == prefix then
				local source_id = target_id:sub(#prefix + 1)
				local found, found_table
				for _, table_name in ipairs(tables) do
					local mods = data.itemMods[table_name] or {}
					found = mods[source_id]
					if found then found_table = table_name break end
				end
				if not found and source_id:gsub("_+$", "") == source_id then
					local entry = by_stripped[source_id]
					if entry then
						source_id = entry.id
						found_table = entry.table_name
						found = data.itemMods[found_table][source_id]
					end
				end
				out[#out + 1] = {
					target_id = target_id,
					target_table = target_table,
					target_lines = mod_lines(target),
					target_type = target.type or "",
					source_id = found and source_id or nil,
					source_table = found_table,
					source_lines = found and mod_lines(found) or nil,
					source_type = found and (found.type or "") or nil,
					source_group = found and found.group or nil,
					source_level = found and found.level or nil,
					target_group = target.group,
					affix = target.affix or "",
					source_affix = found and (found.affix or "") or nil,
				}
			end
		end
		end
		table.sort(out, function(a, b) return a.target_id < b.target_id end)
		return { prefix = prefix, mods = out }
	end

	if method == "get_base_implicits" then
		local base = data.itemBases[tostring(params.base_name or "")]
		if not base then
			error({ code = "ITEM_UNSUPPORTED", message = "unknown base type", details = { base_name = params.base_name } })
		end
		local lines = {}
		for line in ((base.implicit or "") .. "\n"):gmatch("(.-)\n") do
			if line ~= "" then lines[#lines + 1] = line end
		end
		return { base_name = params.base_name, lines = lines }
	end

	if method == "get_mod_lines" then
		local wanted = {}
		for _, id in ipairs(params.ids or {}) do wanted[tostring(id)] = true end
		local prefix = params.prefix and tostring(params.prefix) or nil
		local out = {}
		for _, table_name in ipairs({ "Exclusive", "Item" }) do
			for id, mod in pairs(data.itemMods[table_name] or {}) do
				if not out[id] and (wanted[id] or (prefix and id:sub(1, #prefix) == prefix)) then
					local lines = {}
					for i, line in ipairs(mod) do lines[i] = line end
					out[id] = { lines = lines, table = table_name, group = mod.group or "" }
				end
			end
		end
		return { mods = out }
	end

	if method == "describe_item" then
		local item = parse_item_object(params.item_raw)
		local function lines(list)
			local rows = {}
			for index, modLine in ipairs(list or {}) do
				rows[index] = {
					line = modLine.line,
					fractured = modLine.fractured and true or false,
					desecrated = modLine.desecrated and true or false,
					crafted = modLine.crafted and true or false,
					mutated = modLine.mutated and true or false,
					custom = modLine.custom and true or false,
				}
			end
			return rows
		end
		return {
			name = item.title,
			base_name = item.baseName,
			type = item.type,
			rarity = item.rarity,
			runic = item.runicItem and true or false,
			corrupted = item.corrupted and true or false,
			rune = lines(item.runeModLines),
			enchant = lines(item.enchantModLines),
			implicit = lines(item.implicitModLines),
			explicit = lines(item.explicitModLines),
		}
	end

	-- Re-emit an item with replaced base, implicit and explicit lines; PoB parses the result.
	if method == "rebuild_item" then
		local item = parse_item_object(params.item_raw)
		local base_name = tostring(params.base_name or "")
		local base = data.itemBases[base_name]
		if not base then
			error({ code = "ITEM_UNSUPPORTED", message = "unknown base type", details = { base_name = base_name } })
		end
		local function lines(rows)
			local out = {}
			for index, row in ipairs(rows or {}) do
				out[index] = {
					line = tostring(row.line),
					fractured = row.fractured or nil,
					desecrated = row.desecrated or nil,
					crafted = row.crafted or nil,
				}
			end
			return out
		end
		item.baseName = base_name
		item.base = base
		item.armourData = nil
		item.implicitModLines = lines(params.implicit)
		item.explicitModLines = lines(params.explicit)
		local raw = item:BuildRaw()
		local check = parse_item_object(raw)
		return { item_raw = raw, base_name = check.baseName, type = check.type }
	end

	if method == "evaluate_tree_path" then
		return evaluate_tree_path(params)
	end

	error({ code = "CALC_FAILED", message = "unknown method: " .. tostring(method) })
end

function M.get_equipment()
	local equipment = {}
	for _, slot_name in ipairs(slot_names()) do
		equipment[#equipment + 1] = slot_item_summary(slot_name)
	end
	return equipment
end

function M.handle_json(json_text)
	local req = json.decode(json_text)
	local ok, result = xpcall(function()
		return M.dispatch(req)
	end, function(err)
		if type(err) == "table" and err.code then return err end
		return { code = "CALC_FAILED", message = tostring(err) }
	end)
	if ok then
		return json.encode({ id = req.id, ok = true, result = result })
	end
	return json.encode({ id = req.id, ok = false, error = result })
end

return M
