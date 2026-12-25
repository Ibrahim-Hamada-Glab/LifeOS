import type { Resources } from "./create-i18n";
import type { Language } from "./languages";

export async function loadResources(language: Language): Promise<Resources> {
  if (language === "ar") {
    return (await import("./ar")).default;
  }
  return (await import("./en")).default;
}
