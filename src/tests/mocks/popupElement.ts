import type {JSX} from 'solid-js';

// * the popup around a form is out of a test: its parts pass on what the form gives them, and the props of the popup
// * (`props.show`, `props.onClose`) and of its footer button (`footerButton.callback`) are kept for the test to use.
// * Imported before anything that imports the popups
export const popupElement = {
  props: undefined as any,
  footerButton: undefined as any
};

vi.mock('@components/popups/indexTsx', async() => {
  const {createRoot} = await import('solid-js');
  const Part = (props: {children?: JSX.Element}) => props.children;
  const None = (): JSX.Element => null;
  const PopupElement = Object.assign((props: any) => {
    popupElement.props = props;
    return props.children;
  }, {
    Header: Part,
    Scrollable: Part,
    Body: Part,
    Footer: Part,
    CloseButton: None,
    Title: None,
    FooterButton: (props: any): JSX.Element => {
      popupElement.footerButton = props;
      return null;
    }
  });
  return {default: PopupElement, createPopup: (callback: () => any) => createRoot(callback)};
});
