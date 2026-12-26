import type { I18n } from '../i18n/i18n';
import type { PobService } from './pob.service';

type PobInstallState = 'ok' | 'bad' | 'missing' | 'searching';

export function pobInstallState(pob: Pick<PobService, 'pobConfig' | 'busy' | 'validation'>): PobInstallState {
  if (!pob.pobConfig().pobPath) return pob.busy() ? 'searching' : 'missing';
  return pob.validation()?.valid === false ? 'bad' : 'ok';
}

export function pobInstallText(pob: PobService, i18n: I18n): string {
  const state = pobInstallState(pob);
  if (state === 'searching') return i18n.t('pob.install.searching');
  if (state === 'missing') return i18n.t('pob.install.missing');
  if (state === 'bad') return i18n.t('pob.install.invalid');
  const v = pob.validation()?.version;
  return v && v !== 'unknown' ? i18n.t('pob.install.ok', { v }) : i18n.t('pob.install.okNoVer');
}
