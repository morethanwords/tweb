export const tagBase = (tag: string) => tag.split('-')[0].toLowerCase();

export function makeTinyAsrVariants(getModels: () => {languages: string[], bases: string[]}[]) {
  return (lang: string) => {
    const model = getModels().find((model) => model.bases.includes(tagBase(lang)));
    return model ? model.languages.filter((tag) => tagBase(tag) === tagBase(lang)) : [];
  };
}
