/**
 * `http://<port>.sim.localhost:<server>/`: a development build, or the one the browser suites run on, talks to the simulated Telegram on
 * that port of this machine and to nothing else (src/tests/sim/README.md). A host and not a parameter: a site of its own has storage of its
 * own, and the simulator, which knows none of the keys of a real account, would have the client sign it out and wipe it.
 * A production build has no trace of it: every use is behind `import.meta.env.DEV || import.meta.env.VITE_E2E` on the spot and stands first
 * in its condition, or the bundler would leave a `&& true`.
 */
export const SIM_PORT = import.meta.env.DEV || import.meta.env.VITE_E2E ? readSimPort() : undefined;

function readSimPort() {
  const port = typeof(location) === 'undefined' ? undefined : location.hostname.match(/^(\d{1,5})\.sim\.localhost$/)?.[1];
  return port ? +port : undefined;
}

// * the public half of src/tests/sim/mtproto/simRsaKey.json
export const SIM_RSA_KEY = {
  modulus: 'c00ddeeb6adb1d49354785fe5424413fe88c01dafe18b94ea89193be2b2423c7f1723b511dd0daaa54fb6b919820ac01822b473307001e530e05dc62dbc92d10e2c2fdf5127dce2f98c43a35dfee022b754916114a1f9d84abf83334e98bf5483cc4eb2eaf48b9d2e2478b7cf8f07230844f5ed61e2f82e62f0b4bc8cad01690b68d0fb19a958ede68e146076f12308a2ca61af38194bae4e097ac3c0c1da3763f1a04d39a3914f6178660ea44c6adf0b897ad170c492ce57eb29dd867de470da43a769b7b8ade0933febe61818b1ebabc98b39b030d8d021b9512ba022e5c01e741413b0cb63b457f69aebb8f17fe67c0fa708dab79bb368a741177d153cfef',
  exponent: '010001'
};
