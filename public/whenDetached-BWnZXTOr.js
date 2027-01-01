//# allFunctionsCalledOnLoad
function e(e,t,n=1e3){let r=e?.parentElement;if(!e?.isConnected||!r){t();return}let i=!1,a=()=>{i||(i=!0,o.disconnect(),clearTimeout(s),t())},o=new MutationObserver(()=>{e.isConnected||a()});o.observe(r,{childList:!0});let s=self.setTimeout(a,n)}export{e as t};
//# sourceMappingURL=whenDetached-BWnZXTOr.js.map