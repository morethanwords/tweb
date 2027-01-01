//# allFunctionsCalledOnLoad
function e(e){let t=typeof e?.type==`string`?e.type.match(/^FLOOD_WAIT_(\d+)/):null,n=t&&parseInt(t[1])||0;return n?{hasWaitTime:!0,waitTime:n}:{hasWaitTime:!1}}function t(t){let n=e(t);return n.hasWaitTime?n.waitTime*1e3:0}export{e as n,t};
//# sourceMappingURL=getFloodWaitTime-BDBtzuRa.js.map