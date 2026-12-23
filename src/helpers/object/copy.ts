export default function copy<T>(obj: T): T {
  if(obj === null || typeof(obj) !== 'object') {
    return obj;
  }

  if(obj instanceof Date) {
    return new Date(obj.getTime()) as any;
  }

  if(Array.isArray(obj)) {
    // @ts-ignore
    const clonedArr: T = obj.map((el) => copy(el)) as any as T;
    return clonedArr;
  }

  if(ArrayBuffer.isView(obj)) {
    // @ts-ignore
    return obj.slice();
  }

  // @ts-ignore
  const clonedObj = new obj.constructor();
  for(var prop in obj) {
    if(obj.hasOwnProperty(prop)) {
      clonedObj[prop] = copy(obj[prop]);
    }
  }
  return clonedObj;
}
