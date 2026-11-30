import {Validator} from 'widget-sandbox/host/validator';

/** A validator under `policy` holding the document's skeleton: <html> (id 2) under the root, <body> (id 3) in it. */
export function skeletonValidator(policy: 'strict' | 'compat' = 'strict') {
  const validator = new Validator(() => {});
  validator.setPolicy(policy);
  validator.processOps([{op: 'el', id: 2, tag: 'html'}, {op: 'ins', parent: 1, id: 2, before: null}, {op: 'el', id: 3, tag: 'body'}, {op: 'ins', parent: 2, id: 3, before: null}]);
  return validator;
}
