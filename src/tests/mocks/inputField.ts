/** An input field that is only an input in a container */
export default class InputFieldMock {
  public container = document.createElement('div');
  public input = this.container.appendChild(document.createElement('input'));

  public get value() {
    return this.input.value;
  }

  public set value(value: string) {
    this.input.value = value;
  }

  public isEmpty() {
    return !this.value;
  }
}
