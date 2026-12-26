import type { StudyModule } from "../core/module";

const files = import.meta.glob<{ default: StudyModule }>("../modules/*/index.tsx");

/** Load the modules present. A broken module is reported without blocking the others. */
export async function loadModules() {
  const modules: StudyModule[] = [];
  const broken: string[] = [];
  await Promise.all(Object.entries(files).map(async ([path, load]) => {
    try {
      modules.push((await load()).default);
    } catch (e) {
      console.error(path, e);
      broken.push(path.split("/").at(-2)!);
    }
  }));
  return { modules: modules.sort((a, b) => a.order - b.order), broken };
}
