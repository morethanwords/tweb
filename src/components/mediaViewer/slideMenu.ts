/**
 * A menu belongs to the slide it was opened on (`slide()`). An open the slide outlives (paging while the menu filters
 * or waits for frames) is dropped (`canOpen`); an action only a menu has acts on the slide the shown menu was built for
 * (`target`), even if the menu is shown again as it closes.
 */
export default function createSlideMenu<T>(slide: () => {id: number, target: T}) {
  let builtFor: T;
  return {
    toggle() {
      let opening: {id: number, target: T};
      return {
        onOpenBefore: () => {
          opening = slide();
        },
        onOpen: () => {
          builtFor = opening.target;
        },
        canOpen: () => opening.id === slide().id
      };
    },
    target() {
      const {target} = slide();
      return builtFor === target ? target : undefined;
    }
  };
}
