/** A module that delegates `keyup` as it is evaluated: imported after the client moved to a PiP window, a lazy one */
export default function LateKeyUpInput(props: {onKeyUp: () => void}) {
  return <input onKeyUp={props.onKeyUp} />;
}
