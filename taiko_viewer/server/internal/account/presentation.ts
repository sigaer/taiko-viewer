import { getCookie, type H3Event } from 'h3';
import { resolveViewerLocale } from '../../utils/locale.ts';
import { accountRegion, isArcadeRegion, type ArcadeRegion } from '../../../utils/arcadeRegion.ts';

export type Presentation = { locale: 'zh' | 'ja'; region: ArcadeRegion };

export function viewerPreferences(event: H3Event): Presentation {
  const locale = resolveViewerLocale(event) === 'ja' ? 'ja' : 'zh';
  const selected = getCookie(event, 'viewer_region');
  return { locale, region: isArcadeRegion(selected) ? selected : locale === 'ja' ? 'jp' : 'cn' };
}

// Locale and market are rendering inputs. Only the authenticated binding can
// select the player, external provider and underlying score partition.
export function playerPresentation(source?: string | null, preferences?: Presentation): Presentation {
  return { locale: preferences?.locale ?? 'zh', region: accountRegion(source ?? undefined, preferences?.region) };
}
