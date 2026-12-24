-- Stockfish PoE 2 — Ponte auxiliar Lua carregada dentro do PobLuaHost (PoB2 headless).
-- NAO modifica nenhum arquivo da instalacao do PoB2 nem bridge.lua.
-- Expoe global sf_dispatch(json_text) com:
--   - sf_dump_catalog : exporta arvore real (latestTreeVersion), gemas, suportes, bases e uniques
--   - sf_eval_build   : avalia XML no motor real CalcOffence/CalcDefence e gera exportCode

local json = require "dkjson"

local function safe_num(v)
	if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then
		return v
	end
	return 0
end

local function b64url_encode(data)
	local b = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
	return ((data:gsub('.', function(x)
		local r, bin = '', x:byte()
		for i = 8, 1, -1 do
			r = r .. (bin % 2 ^ i - bin % 2 ^ (i - 1) > 0 and '1' or '0')
		end
		return r
	end) .. '0000'):gsub('%d%d%d?%d?%d?%d?', function(x)
		if #x < 6 then return '' end
		local c = 0
		for i = 1, 6 do
			c = c + (x:sub(i, i) == '1' and 2 ^ (6 - i) or 0)
		end
		return b:sub(c + 1, c + 1)
	end) .. ({ '', '==', '=' })[#data % 3 + 1]):gsub('=', '')
end

local function get_tree_obj()
	local m = __mainObject__ and __mainObject__.main
	if not m then return nil, "none" end
	local tv = latestTreeVersion or "0_1"
	local t = m.tree and m.tree[tv]
	if not t and build and build.spec and build.spec.tree then
		t = build.spec.tree
		tv = build.spec.treeVersion or tv
	end
	if not t and m.tree then
		for k, v in pairs(m.tree) do
			if type(v) == "table" and v.nodes then
				t = v
				tv = tostring(k)
				break
			end
		end
	end
	return t, tv
end

local function to_id_list(tbl)
	local out = {}
	if type(tbl) == "table" then
		for _, v in ipairs(tbl) do
			local n = tonumber(v)
			if n then out[#out + 1] = n end
		end
	end
	return out
end

local function copy_tags(tags)
	local out = {}
	if type(tags) == "table" then
		for k, v in pairs(tags) do
			if v == true then out[#out + 1] = tostring(k) end
		end
	end
	table.sort(out)
	return out
end

local function dump_catalog()
	local tree, tv = get_tree_obj()
	if not tree or not tree.nodes then
		return { ok = false, error = "PoB2 tree nao encontrada" }
	end

	-- Classes (PoB2 XML usa classId 0-based)
	local classes_out = {}
	if type(tree.classes) == "table" then
		for idx, cls in pairs(tree.classes) do
			if type(cls) == "table" and cls.name then
				local cid = tonumber(idx) or 0
				-- Em PoB2 tree.classes pode ser 0-based ou 1-based; normalizar abaixo se tiver [0]
				local ascs = {}
				if type(cls.ascendancies) == "table" then
					for aidx, asc in pairs(cls.ascendancies) do
						if type(asc) == "table" and asc.name then
							local aStart = nil
							if asc.startNodeId then aStart = tonumber(asc.startNodeId) end
							ascs[#ascs + 1] = {
								id = tonumber(aidx) or 0,
								name = tostring(asc.name),
								startNodeId = aStart or 0,
							}
						end
					end
				end
				table.sort(ascs, function(a, b) return a.id < b.id end)
				classes_out[#classes_out + 1] = {
					id = cid,
					name = tostring(cls.name),
					startNodeId = tonumber(cls.startNodeId) or 0,
					ascendancies = ascs,
				}
			end
		end
	end
	table.sort(classes_out, function(a, b) return a.id < b.id end)

	-- Descobrir startNodeId / ascendClassStart se faltarem no objeto class
	local class_start_by_name = {}
	local asc_start_by_name = {}
	for nid, node in pairs(tree.nodes) do
		if type(node) == "table" then
			local id = tonumber(node.id) or tonumber(nid)
			if id then
				if node.type == "ClassStart" and node.classesStart then
					for _, cname in ipairs(node.classesStart) do
						class_start_by_name[tostring(cname)] = id
					end
				end
				if node.type == "AscendClassStart" and node.ascendancyName then
					asc_start_by_name[tostring(node.ascendancyName)] = id
				end
			end
		end
	end
	for _, cls in ipairs(classes_out) do
		if cls.startNodeId == 0 and class_start_by_name[cls.name] then
			cls.startNodeId = class_start_by_name[cls.name]
		end
		for _, asc in ipairs(cls.ascendancies) do
			if asc.startNodeId == 0 and asc_start_by_name[asc.name] then
				asc.startNodeId = asc_start_by_name[asc.name]
			end
		end
	end

	-- Nos + adjacencia bidirecional
	local adj = {}
	local nodes_meta = {}
	local function add_edge(a, b)
		if not a or not b or a == b then return end
		adj[a] = adj[a] or {}
		adj[a][b] = true
		adj[b] = adj[b] or {}
		adj[b][a] = true
	end

	for nid, node in pairs(tree.nodes) do
		local id = tonumber(node.id) or tonumber(nid)
		if id and type(node) == "table" then
			if type(node.linkedId) == "table" then
				for _, lid in ipairs(node.linkedId) do
					local ln = tonumber(lid)
					if ln then add_edge(id, ln) end
				end
			end
			if type(node.out) == "table" then
				for _, lid in ipairs(node.out) do
					local ln = tonumber(lid)
					if ln then add_edge(id, ln) end
				end
			end
			if type(node["in"]) == "table" then
				for _, lid in ipairs(node["in"]) do
					local ln = tonumber(lid)
					if ln then add_edge(id, ln) end
				end
			end
			if type(node.linked) == "table" then
				for _, lnode in ipairs(node.linked) do
					local ln = type(lnode) == "table" and tonumber(lnode.id) or tonumber(lnode)
					if ln then add_edge(id, ln) end
				end
			end
			nodes_meta[id] = node
		end
	end

	local nodes_out = {}
	for id, node in pairs(nodes_meta) do
		local ntype = tostring(node.type or "Normal")
		local sd = {}
		if type(node.sd) == "table" then
			for _, line in ipairs(node.sd) do
				if type(line) == "string" and #line > 0 then
					sd[#sd + 1] = line
				end
			end
		end
		local linked = {}
		if adj[id] then
			for lid, _ in pairs(adj[id]) do
				if nodes_meta[lid] then
					linked[#linked + 1] = lid
				end
			end
			table.sort(linked)
		end
		nodes_out[#nodes_out + 1] = {
			id = id,
			name = tostring(node.name or ""),
			type = ntype,
			ascendancyName = node.ascendancyName and tostring(node.ascendancyName) or "",
			isKeystone = (ntype == "Keystone") or (node.isKeystone == true),
			isNotable = (ntype == "Notable") or (node.isNotable == true),
			isJewelSocket = (ntype == "Socket") or (node.isJewelSocket == true),
			isAttribute = (node.isAttribute == true) or (node.name == "Attribute"),
			sd = sd,
			linked = linked,
		}
	end
	table.sort(nodes_out, function(a, b) return a.id < b.id end)

	-- Gemas ativas e suportes reais
	local active_skills = {}
	local support_gems = {}
	local seen_active = {}
	local seen_sup = {}
	local gems_tbl = data and data.gems or {}
	local skills_tbl = data and data.skills or {}

	for gemId, g in pairs(gems_tbl) do
		if type(g) == "table" and g.name and g.grantedEffectId then
			local tags = g.tags or {}
			local ge = skills_tbl[g.grantedEffectId]
			local is_sup = (tags.support == true) or (ge and ge.support == true) or (g.gemType == "Support")
			local is_active = (tags.grants_active_skill == true) or (ge and not ge.support)
			local tag_list = copy_tags(tags)
			local req_str = safe_num(g.reqStr)
			local req_dex = safe_num(g.reqDex)
			local req_int = safe_num(g.reqInt)
			local max_lvl = safe_num(g.naturalMaxLevel)
			if max_lvl <= 0 then max_lvl = 20 end
			if is_sup and not seen_sup[g.grantedEffectId] then
				seen_sup[g.grantedEffectId] = true
				local req_tags = {}
				if ge and type(ge.requireSkillTypes) == "table" then
					for _, st in ipairs(ge.requireSkillTypes) do
						req_tags[#req_tags + 1] = tostring(st)
					end
				end
				support_gems[#support_gems + 1] = {
					name = tostring(g.name),
					gemId = tostring(gemId),
					skillId = tostring(g.grantedEffectId),
					tagString = tostring(g.tagString or ""),
					tags = tag_list,
					reqStr = req_str,
					reqDex = req_dex,
					reqInt = req_int,
					maxLevel = max_lvl,
					gemFamily = ge and ge.gemFamily and tostring(ge.gemFamily) or "",
					requireSkillTypes = req_tags,
				}
			elseif is_active and not is_sup and not seen_active[g.grantedEffectId] then
				-- Pula gemas de sistema/ocultas
				if not (ge and ge.hidden) then
					seen_active[g.grantedEffectId] = true
					local wtypes = {}
					if ge and type(ge.weaponTypes) == "table" then
						for wk, wv in pairs(ge.weaponTypes) do
							if wv then wtypes[#wtypes + 1] = tostring(wk) end
						end
						table.sort(wtypes)
					end
					active_skills[#active_skills + 1] = {
						name = tostring(g.name),
						gemId = tostring(gemId),
						skillId = tostring(g.grantedEffectId),
						gemType = tostring(g.gemType or ""),
						tagString = tostring(g.tagString or ""),
						tags = tag_list,
						reqStr = req_str,
						reqDex = req_dex,
						reqInt = req_int,
						maxLevel = max_lvl,
						isMinion = (tags.minion == true) or (tags.persistent == true and tostring(g.name):find("Skelet") ~= nil),
						isSpell = (tags.spell == true),
						isAttack = (tags.attack == true),
						isChannel = (tags.channelling == true),
						isTotem = (tags.totem == true),
						isTrigger = (tags.trigger == true),
						isPersistent = (tags.persistent == true),
						weaponTypes = wtypes,
					}
				end
			end
		end
	end
	table.sort(active_skills, function(a, b) return a.name < b.name end)
	table.sort(support_gems, function(a, b) return a.name < b.name end)

	-- Bases de item endgame reais por tipo
	local bases_out = {}
	local bases_tbl = data and data.itemBases or {}
	local allowed_types = {
		["Sceptre"] = true, ["Wand"] = true, ["Staff"] = true, ["Bow"] = true,
		["Crossbow"] = true, ["Quarterstaff"] = true, ["Two Hand Mace"] = true,
		["One Hand Mace"] = true, ["Spear"] = true, ["Shield"] = true, ["Focus"] = true,
		["Buckler"] = true, ["Quiver"] = true, ["Helmet"] = true, ["Body Armour"] = true,
		["Gloves"] = true, ["Boots"] = true, ["Amulet"] = true, ["Ring"] = true, ["Belt"] = true,
	}
	for bkey, b in pairs(bases_tbl) do
		local display_name = (type(b) == "table" and b.name) and tostring(b.name) or tostring(bkey)
		if type(b) == "table" and allowed_types[b.type] and not b.hidden and not display_name:find("^Metadata/") then
			local req = b.req or {}
			local arm = b.armour or {}
			local wep = b.weapon or {}
			local pdps = 0
			if wep.PhysicalMin and wep.PhysicalMax and wep.AttackRateBase then
				pdps = ((wep.PhysicalMin + wep.PhysicalMax) * 0.5) * wep.AttackRateBase
			end
			bases_out[#bases_out + 1] = {
				name = display_name,
				type = tostring(b.type or ""),
				subType = tostring(b.subType or ""),
				reqLevel = safe_num(req.level),
				reqStr = safe_num(req.str),
				reqDex = safe_num(req.dex),
				reqInt = safe_num(req.int),
				armour = safe_num(arm.ArmourBaseMin or arm.ArmourBaseMax or arm.Armour),
				evasion = safe_num(arm.EvasionBaseMin or arm.EvasionBaseMax or arm.Evasion),
				es = safe_num(arm.EnergyShieldBaseMin or arm.EnergyShieldBaseMax or arm.EnergyShield),
				block = safe_num(arm.BlockChance),
				spirit = safe_num(b.implicit and tostring(b.implicit):match("(%d+) to Spirit") or 0),
				physDps = math.floor(pdps + 0.5),
				implicit = b.implicit and tostring(b.implicit) or "",
			}
		end
	end
	table.sort(bases_out, function(a, b)
		if a.type ~= b.type then return a.type < b.type end
		return a.reqLevel > b.reqLevel
	end)

	-- Uniques reais do PoB2
	local uniques_out = {}
	local slot_map = {
		["Helmet"] = "Helmet", ["Body Armour"] = "Body Armour", ["Gloves"] = "Gloves",
		["Boots"] = "Boots", ["Amulet"] = "Amulet", ["Ring"] = "Ring 1", ["Belt"] = "Belt",
		["Shield"] = "Weapon 2", ["Focus"] = "Weapon 2", ["Buckler"] = "Weapon 2", ["Quiver"] = "Weapon 2",
		["Sceptre"] = "Weapon 1", ["Wand"] = "Weapon 1", ["Staff"] = "Weapon 1",
		["Bow"] = "Weapon 1", ["Crossbow"] = "Weapon 1", ["Quarterstaff"] = "Weapon 1",
		["Two Hand Mace"] = "Weapon 1", ["One Hand Mace"] = "Weapon 1", ["Spear"] = "Weapon 1",
		["Two Hand Sword"] = "Weapon 1", ["One Hand Sword"] = "Weapon 1",
		["Two Hand Axe"] = "Weapon 1", ["One Hand Axe"] = "Weapon 1",
		["Dagger"] = "Weapon 1", ["Claw"] = "Weapon 1", ["Flail"] = "Weapon 1",
	}
	local uni_err_shown = false
	local uni_cats = 0
	local uni_raw_count = 0
	if type(data and data.uniques) == "table" then
		for cat, list in pairs(data.uniques) do
			if type(list) == "table" and cat ~= "jewel" and cat ~= "flask" and cat ~= "coin" and cat ~= "fishing" then
				uni_cats = uni_cats + 1
				for _, raw in ipairs(list) do
					if type(raw) == "string" and #raw > 10 then
						uni_raw_count = uni_raw_count + 1
						local full_raw = raw:match("^Rarity:") and raw or ("Rarity: UNIQUE\n" .. raw)
						local ok_it, it = pcall(function()
							local obj = new("Item")
							obj:ParseRaw(full_raw)
							return obj
						end)
						if ok_it and it and it.name and it.baseName then
							if slot_map[it.type] then
								if #uniques_out < 450 then
									uniques_out[#uniques_out + 1] = {
										name = tostring(it.name),
										base = tostring(it.baseName),
										itemType = tostring(it.type),
										slot = slot_map[it.type],
										reqLevel = safe_num(it.requirements and it.requirements.level),
										raw = full_raw,
									}
								end
							end
						end
					end
				end
			end
		end
	end
	if #uniques_out == 0 then
		io.stderr:write("UNI_DIAG cats=" .. tostring(uni_cats) .. " raw_count=" .. tostring(uni_raw_count) .. " has_data_uniques=" .. tostring(data and data.uniques ~= nil) .. "\n")
	end
	table.sort(uniques_out, function(a, b) return a.name < b.name end)

	return {
		ok = true,
		treeVersion = tostring(tv),
		classes = classes_out,
		nodes = nodes_out,
		activeSkills = active_skills,
		supportGems = support_gems,
		bases = bases_out,
		uniques = uniques_out,
	}
end

local function eval_build(params)
	local xml = params and params.xml
	if type(xml) ~= "string" or #xml < 20 then
		return { ok = false, error = "XML vazio ou invalido" }
	end
	local name = (params and params.name) or "Stockfish"
	local ok_ld, err_ld = pcall(loadBuildFromXML, xml, name)
	build = __mainObject__.main.modes["BUILD"]
	if not build or not build.calcsTab then
		return { ok = false, error = "build.calcsTab indisponivel" }
	end
	local bo_ok, bo_err = true, nil
	for _ = 1, 2 do
		local lv = build.characterLevel
		build.buildFlag = true
		local rf_ok, rf_err = pcall(runCallback, "OnFrame")
		if not rf_ok then bo_ok, bo_err = false, rf_err end
		if build.characterLevel == lv and not build.buildFlag then
			break
		end
	end
	local out = build.calcsTab.mainOutput or {}
	if safe_num(out.Life) == 0 and type(build.calcsTab.BuildOutput) == "function" then
		bo_ok, bo_err = pcall(function() build.calcsTab:BuildOutput() end)
		out = build.calcsTab.mainOutput or {}
	end
	if not bo_ok then
		io.stderr:write("EVAL_WARN: " .. tostring(bo_err) .. "\n")
	end
	local player_dps = math.max(
		safe_num(out.FullDPS),
		safe_num(out.CombinedDPS),
		safe_num(out.TotalDPS),
		safe_num(out.TotalDotDPS),
		safe_num(out.AverageDamage)
	)
	local minion_dps = 0
	local active_minions = math.max(0, safe_num(out.ActiveMinionLimit))
	if type(out.Minion) == "table" then
		local m = out.Minion
		local m_one = math.max(
			safe_num(m.FullDPS),
			safe_num(m.CombinedDPS),
			safe_num(m.TotalDPS),
			safe_num(m.TotalDotDPS),
			safe_num(m.AverageDamage)
		)
		local mult = active_minions > 0 and active_minions or 1
		minion_dps = m_one * mult
	end
	local eff_dps = math.max(player_dps, minion_dps)
	local dps_source = (minion_dps > player_dps and minion_dps > 0) and "minion" or "player"

	local active_supports = {}
	local env = build.calcsTab.mainEnv
	if env and env.player and env.player.mainSkill then
		local ms = env.player.mainSkill
		if type(ms.effectList) == "table" then
			for idx, eff in ipairs(ms.effectList) do
				if idx > 1 and eff.grantedEffect and eff.grantedEffect.name then
					active_supports[#active_supports + 1] = tostring(eff.grantedEffect.name)
				end
			end
		end
	end

	local export_code = ""
	if type(Deflate) == "function" then
		local ok_d, comp = pcall(Deflate, xml)
		if ok_d and type(comp) == "string" and #comp > 0 then
			export_code = b64url_encode(comp)
		end
	end

	return {
		ok = true,
		effectiveDps = eff_dps,
		dpsSource = dps_source,
		playerDps = player_dps,
		minionDps = minion_dps,
		activeMinions = active_minions,
		totalEhp = safe_num(out.TotalEHP),
		life = safe_num(out.Life),
		es = safe_num(out.EnergyShield),
		armour = safe_num(out.Armour),
		evasion = safe_num(out.Evasion),
		blockChance = safe_num(out.BlockChance),
		maxHitPhys = safe_num(out.PhysicalMaximumHitTaken),
		maxHitFire = safe_num(out.FireMaximumHitTaken),
		maxHitCold = safe_num(out.ColdMaximumHitTaken),
		maxHitLight = safe_num(out.LightningMaximumHitTaken),
		maxHitChaos = safe_num(out.ChaosMaximumHitTaken),
		fireRes = safe_num(out.FireResist),
		coldRes = safe_num(out.ColdResist),
		lightRes = safe_num(out.LightningResist),
		chaosRes = safe_num(out.ChaosResist),
		spirit = safe_num(out.Spirit),
		spiritUnreserved = safe_num(out.SpiritUnreserved),
		mana = safe_num(out.Mana),
		manaUnreserved = safe_num(out.ManaUnreserved),
		str = safe_num(out.Str),
		dex = safe_num(out.Dex),
		int = safe_num(out.Int),
		moveSpeedMod = safe_num(out.MovementSpeedMod),
		averageDamage = safe_num(out.AverageDamage),
		speed = safe_num(out.Speed or out.HitSpeed),
		critChance = safe_num(out.CritChance),
		critMultiplier = safe_num(out.CritMultiplier),
		physDmgReduction = safe_num(out.PhysicalDamageReduction),
		evadeChance = safe_num(out.EvadeChance),
		lifeRegen = safe_num(out.LifeRegenRecovery or out.LifeRegen),
		esRecharge = safe_num(out.EnergyShieldRecharge),
		activeSupports = active_supports,
		exportCode = export_code,
	}
end

function sf_dispatch(json_text)
	local req = json.decode(json_text)
	local ok, res = xpcall(function()
		local m = req and req.method
		if m == "sf_dump_catalog" then
			return dump_catalog()
		elseif m == "sf_eval_build" then
			return eval_build(req.params)
		else
			return { ok = false, error = "unknown sf method: " .. tostring(m) }
		end
	end, function(err)
		return { ok = false, error = tostring(err) }
	end)
	if ok then
		return json.encode(res)
	end
	return json.encode({ ok = false, error = tostring(res) })
end

return true
