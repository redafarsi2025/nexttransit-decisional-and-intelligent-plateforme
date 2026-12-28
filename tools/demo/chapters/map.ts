// Les sites sur la carte. Celui qui n'a pas de position attend dans « À placer » : le geste se montre en direct.
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

async function* placing({ sector, ids, post }: Stage): Story {
  yield [90, '09:15'];
  for (const { code, position } of sector.sites) {
    if (position) await post('parc', `/map/sites/${idOf(ids.sites, code)}/position`, { position });
  }
}

export const map: Chapter = (stage) => [placing(stage)];
