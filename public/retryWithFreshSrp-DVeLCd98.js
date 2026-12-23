//# allFunctionsCalledOnLoad
async function e(e,t,n){try{return await t(e)}catch(e){if(e?.type!==`SRP_ID_INVALID`)throw e;return t(await n())}}function t(e){return e?.type===`PASSWORD_HASH_INVALID`||e?.type===`SRP_PASSWORD_CHANGED`}export{e as n,t};
//# sourceMappingURL=retryWithFreshSrp-DVeLCd98.js.map