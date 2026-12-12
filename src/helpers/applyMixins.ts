export default function applyMixins(derivedCtor: any, constructors: any[]) {
  constructors.forEach((baseCtor) => {
    Object.getOwnPropertyNames(baseCtor.prototype).forEach((name) => {
      const value: PropertyDescriptor = Object.getOwnPropertyDescriptor(baseCtor.prototype, name) || Object.create(null);
      if(name === 'constructor') {
        return;
      }

      Object.defineProperty(
        derivedCtor.prototype,
        name,
        value
      );
    });
  });
}
