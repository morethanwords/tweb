"use strict";
const $ = id => document.getElementById(id);
let me=null, rooms=[], selected=null, socket=null, generation=0, historyGeneration=0, messages=[], retry=null, pending=null;
async function api(path, options={}) {
  const r=await fetch(path,{...options,headers:{"Content-Type":"application/json",...options.headers}});
  if(!r.ok){const e=new Error("HTTP "+r.status);e.status=r.status;throw e;}
  return r.json();
}
function post(path,data){return api(path,{method:"POST",body:JSON.stringify(data)});}
function signedOut(){
  generation++;historyGeneration++;clearTimeout(retry);if(socket)socket.close();
  socket=null;me=null;rooms=[];selected=null;messages=[];pending=null;
  $("app").hidden=true;$("app").classList.remove("room-open");$("login").hidden=false;
  $("composer").hidden=true;$("older").hidden=true;$("messages").replaceChildren();
  $("title").textContent="Chọn phòng chat";$("body").value="";$("body").disabled=false;
}
function error(e){if(e.status===401)signedOut();else $("error").textContent="Không thể thực hiện: "+e.message;}
function drawRooms(){
  const q=$("search").value.toLowerCase();$("rooms").replaceChildren();
  for(const r of rooms.filter(r=>r.name.toLowerCase().includes(q))){
    const button=document.createElement("button");button.className=r.id===selected?"active":"";
    const avatar=document.createElement("span");avatar.className="avatar";avatar.textContent=r.name.slice(0,2).toUpperCase();
    const label=document.createElement("span");label.textContent=r.name;button.append(avatar,label);
    button.onclick=()=>openRoom(r);$("rooms").append(button);
  }
}
function drawMessages(scroll){
  const history=$("history"), distance=history.scrollHeight-history.scrollTop;
  $("messages").replaceChildren();
  for(const m of messages){
    const b=document.createElement("article");b.className="bubble"+(m.user_id===me.id?" own":"");
    const name=document.createElement("strong");name.textContent=m.name;
    const body=document.createElement("div");body.textContent=m.body;
    const time=document.createElement("time");time.textContent=new Date(m.created*1000).toLocaleString();
    b.append(name,body,time);$("messages").append(b);
  }
  history.scrollTop=scroll?history.scrollHeight:Math.max(0,history.scrollHeight-distance);
}
async function refresh(){
  const g=generation;
  const result=await api("/api/rooms");if(g!==generation||!me)return;
  rooms=result;drawRooms();
  if(selected!==null){
    if(!rooms.some(r=>r.id===selected)){selected=null;messages=[];$("messages").replaceChildren();$("composer").hidden=true;$("older").hidden=true;$("title").textContent="Chọn phòng chat";$("app").classList.remove("room-open");return;}
    await loadMessages(false);
  }
}
async function loadMessages(older){
  const id=selected,g=generation,h=++historyGeneration;
  const before=older&&messages.length?"?before="+messages[0].id:"";
  const rows=await api("/api/rooms/"+id+"/messages"+before);
  if(g!==generation||h!==historyGeneration||id!==selected||!me)return;
  const combined=new Map([...messages,...rows].map(m=>[m.id,m]));
  messages=[...combined.values()].sort((a,b)=>a.id-b.id);
  if(older||messages.length===rows.length)$("older").hidden=rows.length<100;
  drawMessages(!older);
}
function openRoom(r){
  if(pending&&pending.room!==r.id){$("error").textContent="Hãy gửi lại hoặc đăng xuất để bỏ tin nhắn đang chờ.";return;}
  selected=r.id;messages=[];$("messages").replaceChildren();$("title").textContent=r.name;
  $("composer").hidden=false;$("older").hidden=true;$("app").classList.add("room-open");drawRooms();
  loadMessages(false).catch(error);
}
function connect(){
  if(!me)return;const g=generation;
  const ws=new WebSocket("wss://"+location.host+"/ws");socket=ws;
  ws.onopen=()=>{if(g===generation)$("status").textContent="Đã kết nối";};
  ws.onmessage=()=>{if(g===generation)refresh().catch(error);};
  ws.onclose=()=>{if(g!==generation||!me)return;$("status").textContent="Đang kết nối lại";retry=setTimeout(async()=>{try{await api("/api/me");if(g===generation)connect();}catch(e){if(e.status===401)signedOut();else if(g===generation)connect();}},2000);};
}
async function start(account){me=account;$("account").textContent=account.name;$("login").hidden=true;$("app").hidden=false;await refresh();connect();}
$("loginForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);$("loginError").textContent="";try{await start(await post("/api/login",{name:f.get("name"),password:f.get("password")}));e.target.reset();}catch(e){$("loginError").textContent="Đăng nhập thất bại: "+e.message;}};
$("logout").onclick=async()=>{try{await post("/api/logout",{});signedOut();}catch(e){error(e);}};
$("search").oninput=drawRooms;
$("back").onclick=()=>$("app").classList.remove("room-open");
$("older").onclick=()=>loadMessages(true).catch(error);
$("composer").onsubmit=async e=>{
  e.preventDefault();const input=$("body"),body=input.value.trim(),rid=selected,g=generation;if(!body||rid===null||input.disabled)return;
  if(!pending||pending.body!==body)pending={body,room:rid,nonce:crypto.randomUUID()};
  input.disabled=true;$("error").textContent="";
  try{await post("/api/rooms/"+rid+"/messages",{body:pending.body,nonce:pending.nonce});if(g===generation){pending=null;input.value="";await refresh();}}
  catch(e){if(g===generation)error(e);}
  finally{if(g===generation){input.disabled=false;input.focus();}}
};
api("/api/me").then(start).catch(e=>{if(e.status!==401)$("loginError").textContent="Máy chủ chưa sẵn sàng";});
