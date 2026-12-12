import {AttributeKey} from '.';

export default class SDPAttributeSplitted {
  #key: AttributeKey;
  #value: string;

  constructor(key: AttributeKey, value: string) {
    this.#key = key;
    this.#value = value;
  }

  public get key() {
    return this.#key;
  }

  public get value() {
    return this.#value;
  }
}
