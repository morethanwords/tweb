//# allFunctionsCalledOnLoad
import{i as e}from"./rolldown-runtime-DDvrmfLA.js";import{$d as t,Ad as n,Co as r,Dd as i,Fd as a,Gd as o,Il as s,Ml as c,Pi as l,Qd as u,Rd as d,So as f,Vd as p,Xn as m,Yn as h,Zd as g,fa as _,fo as v,go as y,kl as b,mo as x,po as S,vo as C,wl as ee,yo as w}from"./index-pTsSNpAp.js";import{a as T,d as E,i as te,l as D,u as O}from"./geometry-iafQiFsV.js";import{s as k}from"./dotRendererProgram-eqgiVoxg.js";import{Ct as A,xt as ne,yt as re}from"./app3-vp5rieqW.js";import{a as j,i as M,o as ie,r as N,t as ae}from"./cardScroll-Bokpyi6w.js";import{Tn as P}from"./app4-Dzs2dbib.js";import{i as F,n as I,r as oe}from"./createSvgElement-BbmIeBwq.js";import{n as se,t as ce}from"./stage-Cq9qhCz0.js";import{i as le,r as L}from"./dom-DoJ3snOd.js";import{t as R}from"./BigInteger-CijZ7qhB.js";import{t as z}from"./pull-DBZA4Ouj.js";import{f as ue,i as B,l as V}from"./format-DBj-SA_r.js";import{t as H}from"./wallet.module-BZAqy1vY.js";var de=[[87.12,47],[312.6,156],[29.72,22],[249.06,195],[121.97,62],[227.53,138],[248.03,164],[69.69,20],[127.09,36],[56.37,67],[177,24],[219,53],[284,28],[338,48],[330,112],[292,132],[181,151],[142,172],[47,145],[95,112]],U=[.05,.63,.22,.87,.42,.12,.74,.33,.55,.94,.18,.69,.38,.81,.27,.58,.96,.47,.07,.76],W=[370,220];function G(e=3){let t=document.createElement(`canvas`);t.width=Math.round(M.width*e),t.height=Math.round(M.height*e);let n=t.getContext(`2d`);if(!n)return t;n.scale(e,e);let r=M.width/W[0],i=M.height/W[1],a=Math.min(r,i);return de.forEach(([e,t],o)=>{let s=e*r,c=t*i;n.beginPath();for(let e=0;e<8;e++){let t=(e%2?1.215:4.05)*a,r=-Math.PI/2+e*Math.PI/4;n.lineTo(s+t*Math.cos(r),c+t*Math.sin(r))}n.closePath(),n.fillStyle=`rgb(255, ${Math.round(U[o]*255)}, 0)`,n.fill()}),t}function K(){let e=625341585,t=()=>(e^=e<<13,e>>>=0,e^=e>>>17,e^=e<<5,e>>>=0,(e&65535)/65535),n=new Float32Array(65536);for(let e=0;e<n.length;e++)n[e]=t();let r=new Uint8Array(65536);for(let e=0;e<256;e++)for(let i=0;i<256;i++){let a=0;for(let t=-9;t<=9;t++)a+=n[e*256+(i+t+256)%256];let o=a/19;o=.5+(o-.5)*3.4;let s=.68*o+.32*t();r[e*256+i]=Math.max(0,Math.min(255,s*255))}return{data:r,size:256}}var fe=`M20.5427 19.9812C21.0105 19.9812 21.4057 19.9802 21.7283 20.0066C22.0593 20.0336 22.3785 20.0931 22.6824 20.2478C23.1428 20.4824 23.5171 20.8577 23.7517 21.3181C23.9064 21.6219 23.9659 21.9412 23.9929 22.2722C24.0192 22.5947 24.0193 22.9903 24.0193 23.4578V24.8288C24.0193 25.2965 24.0192 25.6919 23.9929 26.0144C23.9658 26.3454 23.9065 26.6647 23.7517 26.9685C23.517 27.4288 23.1427 27.8032 22.6824 28.0378C22.3785 28.1926 22.0594 28.252 21.7283 28.279C21.4057 28.3054 21.0105 28.3054 20.5427 28.3054H19.1716C18.7039 28.3054 18.3086 28.3054 17.9861 28.279C17.655 28.252 17.3358 28.1926 17.032 28.0378C16.5716 27.8032 16.1963 27.4289 15.9617 26.9685C15.807 26.6648 15.7475 26.3453 15.7205 26.0144C15.6941 25.6919 15.6951 25.2965 15.6951 24.8288V23.4578C15.6951 22.9903 15.6942 22.5947 15.7205 22.2722C15.7475 21.9413 15.8071 21.6218 15.9617 21.3181C16.1963 20.8576 16.5715 20.4825 17.032 20.2478C17.3358 20.0931 17.6551 20.0336 17.9861 20.0066C18.3086 19.9803 18.7039 19.9812 19.1716 19.9812H20.5427ZM27.9568 25.6423C28.1965 25.6423 28.3173 25.6426 28.4089 25.6892C28.4893 25.7302 28.5544 25.7963 28.5955 25.8767C28.6421 25.9683 28.6423 26.0883 28.6423 26.3279V27.0994C28.6423 27.3393 28.6421 27.4598 28.5955 27.5515C28.5544 27.632 28.4894 27.6979 28.4089 27.739C28.3173 27.7857 28.1967 27.7859 27.9568 27.7859H27.1853C26.9459 27.7859 26.8257 27.7855 26.7341 27.739C26.6537 27.6979 26.5877 27.632 26.5466 27.5515C26.5001 27.4599 26.4997 27.3391 26.4997 27.0994V26.3279C26.4997 26.0883 26.5 25.9683 26.5466 25.8767C26.5877 25.7961 26.6536 25.7303 26.7341 25.6892C26.8257 25.6427 26.9458 25.6423 27.1853 25.6423H27.9568ZM33.0994 25.6423C33.3391 25.6423 33.4599 25.6426 33.5515 25.6892C33.632 25.7302 33.6979 25.7962 33.739 25.8767C33.7856 25.9683 33.7859 26.0885 33.7859 26.3279V27.0994C33.7859 27.3392 33.7856 27.4599 33.739 27.5515C33.6979 27.6321 33.6321 27.6979 33.5515 27.739C33.4599 27.7856 33.3392 27.7859 33.0994 27.7859H32.3279C32.0885 27.7859 31.9683 27.7856 31.8767 27.739C31.7962 27.6979 31.7302 27.632 31.6892 27.5515C31.6426 27.4599 31.6423 27.3391 31.6423 27.0994V26.3279C31.6423 26.0884 31.6426 25.9683 31.6892 25.8767C31.7303 25.7961 31.7961 25.7303 31.8767 25.6892C31.9683 25.6426 32.0884 25.6423 32.3279 25.6423H33.0994ZM19.1716 21.448C18.6796 21.448 18.3543 21.4482 18.1052 21.4685C17.8648 21.4882 17.7597 21.5225 17.697 21.5544C17.5127 21.6485 17.3623 21.7988 17.2683 21.9831C17.2364 22.0459 17.202 22.1513 17.1824 22.3913C17.1621 22.6403 17.1619 22.966 17.1619 23.4578V24.8288C17.1619 25.3207 17.162 25.6463 17.1824 25.8953C17.202 26.1347 17.2364 26.2397 17.2683 26.3025C17.3623 26.4867 17.5128 26.6372 17.697 26.7312C17.7598 26.7631 17.865 26.7975 18.1052 26.8171C18.3543 26.8375 18.6796 26.8386 19.1716 26.8386H20.5427C21.0348 26.8386 21.3601 26.8375 21.6091 26.8171C21.8491 26.7975 21.9536 26.7631 22.0164 26.7312C22.2008 26.6372 22.351 26.4869 22.4451 26.3025C22.477 26.2398 22.5114 26.1351 22.531 25.8953C22.5513 25.6463 22.5525 25.3207 22.5525 24.8288V23.4578C22.5525 22.966 22.5513 22.6403 22.531 22.3913C22.5114 22.1514 22.477 22.0459 22.4451 21.9831C22.351 21.7989 22.2007 21.6484 22.0164 21.5544C21.9536 21.5226 21.8488 21.4881 21.6091 21.4685C21.3601 21.4482 21.0348 21.448 20.5427 21.448H19.1716ZM30.5281 23.071C30.7678 23.071 30.8886 23.0714 30.9802 23.1179C31.0607 23.159 31.1266 23.225 31.1677 23.3054C31.2142 23.397 31.2136 23.5172 31.2136 23.7566V24.5281C31.2136 24.768 31.2144 24.8886 31.1677 24.9802C31.1266 25.0609 31.0609 25.1266 30.9802 25.1677C30.8886 25.2144 30.768 25.2136 30.5281 25.2136H29.7566C29.5172 25.2136 29.397 25.2142 29.3054 25.1677C29.225 25.1266 29.159 25.0607 29.1179 24.9802C29.0714 24.8886 29.071 24.7678 29.071 24.5281V23.7566C29.071 23.5171 29.0713 23.397 29.1179 23.3054C29.159 23.2248 29.2248 23.159 29.3054 23.1179C29.397 23.0713 29.5171 23.071 29.7566 23.071H30.5281ZM27.9568 20.4997C28.1965 20.4997 28.3173 20.5001 28.4089 20.5466C28.4893 20.5877 28.5544 20.6537 28.5955 20.7341C28.6421 20.8257 28.6423 20.9457 28.6423 21.1853V21.9568C28.6423 22.1967 28.6421 22.3173 28.5955 22.4089C28.5544 22.4892 28.4892 22.5544 28.4089 22.5955C28.3173 22.6421 28.1967 22.6423 27.9568 22.6423H27.1853C26.9457 22.6423 26.8257 22.6421 26.7341 22.5955C26.6537 22.5544 26.5877 22.4893 26.5466 22.4089C26.5001 22.3173 26.4997 22.1965 26.4997 21.9568V21.1853C26.4997 20.9458 26.5001 20.8257 26.5466 20.7341C26.5877 20.6536 26.6536 20.5877 26.7341 20.5466C26.8257 20.5001 26.9458 20.4997 27.1853 20.4997H27.9568ZM33.0994 20.4997C33.3391 20.4997 33.4599 20.5001 33.5515 20.5466C33.632 20.5877 33.6979 20.6537 33.739 20.7341C33.7855 20.8257 33.7859 20.9459 33.7859 21.1853V21.9568C33.7859 22.1967 33.7857 22.3173 33.739 22.4089C33.6979 22.4894 33.632 22.5544 33.5515 22.5955C33.4598 22.6421 33.3393 22.6423 33.0994 22.6423H32.3279C32.0883 22.6423 31.9683 22.6421 31.8767 22.5955C31.7963 22.5544 31.7302 22.4893 31.6892 22.4089C31.6426 22.3173 31.6423 22.1965 31.6423 21.9568V21.1853C31.6423 20.9458 31.6427 20.8257 31.6892 20.7341C31.7303 20.6536 31.7961 20.5877 31.8767 20.5466C31.9683 20.5 32.0883 20.4997 32.3279 20.4997H33.0994ZM20.5427 9.69506C21.0105 9.69506 21.4057 9.69411 21.7283 9.72045C22.0593 9.7475 22.3785 9.80692 22.6824 9.96166C23.1429 10.1963 23.517 10.5715 23.7517 11.032C23.9065 11.3359 23.9659 11.655 23.9929 11.9861C24.0192 12.3086 24.0193 12.7039 24.0193 13.1716V14.5427C24.0193 15.0106 24.0193 15.4057 23.9929 15.7283C23.9659 16.0595 23.9066 16.3784 23.7517 16.6824C23.517 17.1429 23.1429 17.517 22.6824 17.7517C22.3784 17.9066 22.0595 17.9659 21.7283 17.9929C21.4057 18.0193 21.0106 18.0193 20.5427 18.0193H19.1716C18.7039 18.0193 18.3086 18.0192 17.9861 17.9929C17.655 17.9659 17.3359 17.9065 17.032 17.7517C16.5715 17.517 16.1963 17.1429 15.9617 16.6824C15.8069 16.3785 15.7475 16.0593 15.7205 15.7283C15.6941 15.4057 15.6951 15.0105 15.6951 14.5427V13.1716C15.6951 12.7039 15.6941 12.3086 15.7205 11.9861C15.7475 11.6551 15.807 11.3358 15.9617 11.032C16.1963 10.5715 16.5715 10.1963 17.032 9.96166C17.3358 9.80697 17.6551 9.7475 17.9861 9.72045C18.3086 9.69413 18.7039 9.69506 19.1716 9.69506H20.5427ZM30.8288 9.69506C31.2965 9.69506 31.6919 9.69412 32.0144 9.72045C32.3453 9.74752 32.6648 9.80698 32.9685 9.96166C33.4289 10.1963 33.8032 10.5716 34.0378 11.032C34.1926 11.3358 34.252 11.655 34.279 11.9861C34.3054 12.3086 34.3054 12.7039 34.3054 13.1716V14.5427C34.3054 15.0105 34.3054 15.4057 34.279 15.7283C34.252 16.0594 34.1926 16.3785 34.0378 16.6824C33.8032 17.1427 33.4288 17.517 32.9685 17.7517C32.6647 17.9065 32.3454 17.9658 32.0144 17.9929C31.6919 18.0192 31.2965 18.0193 30.8288 18.0193H29.4578C28.9903 18.0193 28.5947 18.0192 28.2722 17.9929C27.9412 17.9659 27.6219 17.9064 27.3181 17.7517C26.8577 17.5171 26.4824 17.1428 26.2478 16.6824C26.0931 16.3785 26.0336 16.0593 26.0066 15.7283C25.9802 15.4057 25.9812 15.0105 25.9812 14.5427V13.1716C25.9812 12.7039 25.9803 12.3086 26.0066 11.9861C26.0336 11.6551 26.0931 11.3358 26.2478 11.032C26.4825 10.5715 26.8576 10.1963 27.3181 9.96166C27.6218 9.80709 27.9413 9.74749 28.2722 9.72045C28.5947 9.69416 28.9903 9.69506 29.4578 9.69506H30.8288ZM19.1716 11.1619C18.6796 11.1619 18.3543 11.162 18.1052 11.1824C17.8648 11.202 17.7597 11.2363 17.697 11.2683C17.5126 11.3623 17.3623 11.5126 17.2683 11.697C17.2363 11.7597 17.202 11.8648 17.1824 12.1052C17.162 12.3543 17.1619 12.6796 17.1619 13.1716V14.5427C17.1619 15.0348 17.162 15.3601 17.1824 15.6091C17.202 15.8488 17.2364 15.9536 17.2683 16.0164C17.3623 16.2007 17.5127 16.351 17.697 16.4451C17.7597 16.477 17.8648 16.5113 18.1052 16.531C18.3543 16.5513 18.6796 16.5525 19.1716 16.5525H20.5427C21.0348 16.5525 21.3601 16.5513 21.6091 16.531C21.8493 16.5114 21.9536 16.477 22.0164 16.4451C22.2009 16.351 22.351 16.2009 22.4451 16.0164C22.477 15.9536 22.5114 15.8493 22.531 15.6091C22.5513 15.3601 22.5525 15.0348 22.5525 14.5427V13.1716C22.5525 12.6796 22.5513 12.3543 22.531 12.1052C22.5113 11.8648 22.477 11.7597 22.4451 11.697C22.351 11.5127 22.2007 11.3623 22.0164 11.2683C21.9536 11.2364 21.8488 11.202 21.6091 11.1824C21.3601 11.162 21.0348 11.1619 20.5427 11.1619H19.1716ZM29.4578 11.1619C28.966 11.1619 28.6403 11.1621 28.3913 11.1824C28.1513 11.202 28.0459 11.2364 27.9831 11.2683C27.7988 11.3623 27.6485 11.5127 27.5544 11.697C27.5225 11.7597 27.4882 11.8648 27.4685 12.1052C27.4482 12.3543 27.448 12.6796 27.448 13.1716V14.5427C27.448 15.0348 27.4482 15.3601 27.4685 15.6091C27.4881 15.8488 27.5226 15.9536 27.5544 16.0164C27.6484 16.2007 27.7989 16.351 27.9831 16.4451C28.0459 16.477 28.1514 16.5114 28.3913 16.531C28.6403 16.5513 28.966 16.5525 29.4578 16.5525H30.8288C31.3207 16.5525 31.6463 16.5513 31.8953 16.531C32.1351 16.5114 32.2398 16.477 32.3025 16.4451C32.4869 16.351 32.6372 16.2008 32.7312 16.0164C32.7631 15.9536 32.7975 15.8491 32.8171 15.6091C32.8375 15.3601 32.8386 15.0348 32.8386 14.5427V13.1716C32.8386 12.6796 32.8375 12.3543 32.8171 12.1052C32.7975 11.865 32.7631 11.7598 32.7312 11.697C32.6372 11.5128 32.4867 11.3623 32.3025 11.2683C32.2397 11.2364 32.1347 11.202 31.8953 11.1824C31.6463 11.162 31.3207 11.1619 30.8288 11.1619H29.4578Z`;function pe(e=8){let t=document.createElement(`canvas`);t.width=N.width*e,t.height=N.height*e;let n=t.getContext(`2d`);return n&&(n.scale(e,e),n.fillStyle=`#fff`,n.fill(new Path2D(fe))),t}var q,J=`#version 300 es
precision highp float;
uniform vec4 u_front[4];   // face corners: bottom-left, bottom-right, top-left, top-right
uniform vec4 u_back[4];
uniform int u_slices;
uniform bool u_edge;       // the edge's slices, a ring of ten vertices each; or else the face, four
uniform vec2 u_size;       // the card in design points
uniform vec4 u_aa;         // layer pixels, card pixels
out vec2 v_uv;
out float v_layer;

const vec2 UVS[4] = vec2[4](vec2(0, 1), vec2(1, 1), vec2(0, 0), vec2(1, 0));
const vec2 DIRS[4] = vec2[4](vec2(-1, -1), vec2(1, -1), vec2(-1, 1), vec2(1, 1));
// A slice's ring: its corners round the card, closed \u2014 top-left, top-right, bottom-right, bottom-left, top-left.
const int RING[5] = int[5](2, 3, 1, 0, 2);
// How far into the card a slice's ring reaches: the fragment shader keeps 9 points of it, all a tilt can show.
const float RING_WIDTH = 10.0;

void main() {
  float depth = u_edge ? float(gl_InstanceID) / float(max(u_slices - 1, 1)) : 1.0;
  vec4 corners[4];
  for (int i = 0; i < 4; i++) corners[i] = mix(u_back[i], u_front[i], depth);
  int id = u_edge ? RING[gl_VertexID / 2] : gl_VertexID;
  vec2 uv = UVS[id];
  if (u_edge && gl_VertexID % 2 == 1) {
    // * the ring's inner side: the card's plane is projected linearly in clip space, so its point is the corners' blend
    uv += sign(0.5 - uv) * RING_WIDTH / u_size;
    gl_Position = corners[2] + uv.x * (corners[3] - corners[2]) + uv.y * (corners[0] - corners[2]);
  } else {
    // A quad slightly wider than the card \u2014 the shader antialiases the edge itself.
    const float inset = 2.0;
    vec4 p = corners[id];
    vec2 ndc = p.xy / p.w + DIRS[id] * inset * 2.0 / max(u_aa.xy, vec2(1));
    gl_Position = vec4(ndc * p.w, 0, p.w);
    uv += vec2(DIRS[id].x, -DIRS[id].y) * inset / max(u_aa.zw, vec2(1));
  }
  v_uv = uv;
  v_layer = u_edge ? depth : 2.0;
}`,me=`#version 300 es
precision highp float;
uniform float u_time;
uniform vec2 u_highlightTilt;  // nod, turn \u2014 with the gyroscope and the idle sway
uniform vec2 u_surfaceTilt;    // nod, turn \u2014 without the idle sway
uniform vec2 u_size;           // the card in design points
uniform sampler2D u_stars;
uniform sampler2D u_noise;
uniform sampler2D u_qr;
uniform vec2 u_lensCenter;
uniform float u_lensStrength;
uniform float u_lensSpin;
uniform int u_lensCount;
uniform vec2 u_chip;       // the QR chip's alpha and blur: it fades with the card's details as the card folds
uniform float u_chipX;     // the left edge of the chip's box: at the inline end, mirrored right to left with the card's text
uniform vec2 u_hull[48];
in vec2 v_uv;
in float v_layer;
out vec4 fragColor;

#define PI 3.14159265358979
const float RADIUS = 20.0;
// The QR chip's box: its size, which is iOS's chip in its own points, and its top on the card.
const vec2 CHIP_SIZE = vec2(${N.width.toFixed(1)}, ${N.height.toFixed(1)});
const float CHIP_Y = ${N.y.toFixed(1)};

float roundRect(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
vec2 roundRectNormal(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - (halfSize - r);
  vec2 n = (q.x > 0.0 && q.y > 0.0) ? normalize(q) : (q.x > q.y ? vec2(1, 0) : vec2(0, 1));
  return n * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
}
float hash(float v) { return fract(sin(v * 127.1) * 43758.5453); }
vec3 linearToSrgb(vec3 v) {
  v = max(v, vec3(0));
  return mix(1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, v * 12.92, lessThanEqual(v, vec3(0.0031308)));
}
// The card's colour is saturated as it is put on screen (iOS walletCardApplySaturation).
vec3 saturated(vec3 v) {
  float luminance = dot(v, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(luminance), v, 1.6), 0.0, 1.0);
}

// The lens of the grown gem: inside its silhouette the metal is magnified and broken
// into facets that run with the gem's rotation. Maps a card point.
vec2 lensPoint(vec2 position) {
  int n = u_lensCount;
  if (n < 3 || u_lensStrength <= 0.001) return position;
  bool inside = false;
  float best = 1e9;
  float radius = 0.0;
  for (int i = 0, j = n - 1; i < 48; j = i++) {
    if (i >= n) break;
    vec2 a = u_hull[i], b = u_hull[j];
    if (((a.y > position.y) != (b.y > position.y)) &&
        (position.x < (b.x - a.x) * (position.y - a.y) / (b.y - a.y) + a.x)) inside = !inside;
    vec2 e = b - a;
    float h = clamp(dot(position - a, e) / max(dot(e, e), 1e-4), 0.0, 1.0);
    best = min(best, distance(position, a + e * h));
    radius = max(radius, distance(a, u_lensCenter));
  }
  if (!inside) return position;
  float edge = smoothstep(0.0, 4.0, best) * u_lensStrength;
  vec2 d = position - u_lensCenter;
  vec2 q = d / max(radius, 1.0);
  float u = (asin(clamp(q.x, -0.999, 0.999)) - u_lensSpin) / (PI / 4.0);
  float wave = sin(PI * u);
  float prism = sign(wave) * pow(abs(wave), 0.6);
  float crown = 1.0 - smoothstep(-0.25, 0.05, q.y);
  vec2 bend = vec2(prism * 0.12, mix(-0.08 * q.y, 0.09, crown)) * radius;
  float zoom = mix(0.84, 0.72, crown * (1.0 - smoothstep(0.2, 0.6, abs(q.x))));
  return u_lensCenter + d * mix(1.0, zoom, edge) + bend * edge;
}

// A soft falloff of light: 1 at the middle, 1/e a unit off it.
float bell(float x) { return exp(-x * x); }

// How much of a pixel a shape covers, from its signed distance and the antialiasing width.
float inside(float d, float aa) { return 1.0 - smoothstep(-aa, aa, d); }

vec3 softLightWhite(vec3 b) {
  return mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, lessThanEqual(b, vec3(0.25)));
}

// The QR chip of the iOS card, in its 50\u00D738 points (cp: its top-left corner at 268.5, 82, as in the iOS shader):
// light brushed metal under a sky that follows the tilt, a glint sliding over it, a chamfer, a blue rim, the icon
// pressed in, and a faint socket around it. Premultiplied, in sRGB. The blur (points) softens it as the card folds.
vec4 qrChip(vec2 cp, vec2 surface, float blur) {
  const vec2 center = vec2(293.5, 101.0);
  const vec2 chipHalf = vec2(25.0, 19.0);
  const float radius = 9.0;
  vec2 local = cp - center;
  float d = roundRect(local, chipHalf, radius);
  float aa = max(0.6 * fwidth(d), 0.001) + blur;
  float socket = (1.0 - smoothstep(0.0, 1.2 + blur, d)) * 0.10;
  if (d >= 2.0 + blur) return vec4(0.0, 0.0, 0.0, socket);

  vec2 q = local / chipHalf;
  float horizon = 0.10 + 0.55 * surface.y - 0.18 * surface.x;
  float sky = 1.0 - smoothstep(horizon - 0.55, horizon + 0.85, q.y + 0.18 * q.x);
  vec3 metal = mix(vec3(0.66, 0.78, 0.93), vec3(0.955, 0.975, 1.0), sky);
  float brush = texture(u_noise, cp * vec2(0.012, 1.4)).r;
  float brushFine = texture(u_noise, cp * vec2(0.03, 3.1)).r;
  float grain = (brush - 0.5) * 0.020 + (brushFine - 0.5) * 0.014;
  metal *= 1.0 + grain;

  float slide = 0.10 + 0.95 * surface.x - 0.55 * surface.y + 0.12 * sin(u_time * 0.45);
  float across = dot(q, normalize(vec2(1.0, -0.45)));
  float soft = bell((across - slide) / 0.55);
  float sharp = bell((across - slide) / 0.10);
  metal = mix(metal, vec3(1), soft * 0.22 + sharp * (0.30 + grain * 6.0));

  float inner = roundRect(local, chipHalf - 1.0, radius - 1.0);
  vec2 n = roundRectNormal(local, chipHalf - 1.0, radius - 1.0);
  vec2 light = normalize(vec2(-0.55 - 0.7 * surface.x, -0.85 + 0.6 * surface.y));
  metal = mix(metal, vec3(0.98, 0.99, 1.0), smoothstep(-5.0, 0.0, inner) * 0.18);
  metal -= smoothstep(-1.3, -0.1, inner) * dot(n, light) * 0.12;
  metal = clamp(metal, 0.0, 1.0);

  // The icon is pressed in: a light lip a point below it, its upper edge in shade.
  vec2 qrUV = (cp - vec2(268.5, 82.0)) / CHIP_SIZE;
  float ink = texture(u_qr, qrUV).a;
  float lip = texture(u_qr, qrUV - vec2(0.0, 1.0 / CHIP_SIZE.y)).a;
  float upper = texture(u_qr, qrUV + vec2(0.0, 0.55 / CHIP_SIZE.y)).a;
  metal = mix(metal, vec3(0.90, 0.93, 0.96), lip * (1.0 - ink));
  vec3 inkColor = vec3(0.459, 0.486, 0.514);
  metal = mix(metal, mix(inkColor * 0.80, inkColor, upper), ink);

  vec3 rim = vec3(0.047, 0.451, 0.835) * (0.92 + 0.16 * dot(n, light));
  vec3 chip = mix(metal, rim, smoothstep(-1.0 - aa, -1.0 + aa, d));
  float cover = inside(d, aa);
  return vec4(chip * cover, cover + socket * (1.0 - cover));
}

void main() {
  vec2 size = u_size;
  vec2 halfSize = size * 0.5;
  vec2 surface = clamp(vec2(u_surfaceTilt.y / 0.30, u_surfaceTilt.x / 0.20), vec2(-1), vec2(1));

  // The edge. A slice is a ring round the card, and only its part outside the face shows.
  if (v_layer < 1.5) {
    float t = v_layer;
    vec2 p = v_uv * size - halfSize;
    float d = roundRect(p, halfSize, RADIUS);
    if (d < -9.0) discard;
    float cover = inside(d, max(0.5 * fwidth(d), 0.001));
    vec2 n = roundRectNormal(p, halfSize, RADIUS);
    // Light from above and slightly left: the top edge is lighter than the bottom.
    float diffuse = 0.5 + 0.5 * dot(n, normalize(vec2(-0.35, -1.0)));
    // The rim is a flat cut of blue metal, darker than the face.
    float lines = 1.0 + (hash(floor(t * 9.0) + 3.1) - 0.5) * 0.05;
    vec3 edge = vec3(0.014, 0.085, 0.40) * (0.62 + 0.62 * diffuse) * lines;
    vec2 along = vec2(-n.y, n.x);
    float run = dot(p, along) / max(halfSize.x, 1.0);
    float streak = bell((run - (surface.x * 0.9 - surface.y * 0.7)) / 0.38);
    edge += vec3(0.30, 0.62, 1.0) * streak * 0.18 * (0.35 + 0.65 * diffuse);
    edge += vec3(0.30, 0.62, 1.0) * step(0.88, t) * (0.18 + 0.40 * diffuse);
    // * saturated as the face is, and calibrated as on iOS
    vec3 color = clamp(saturated(linearToSrgb(edge)) * vec3(1.05933, 0.912212, 0.968627), 0.0, 1.0);
    fragColor = vec4(color * cover, cover);
    return;
  }

  // The card's edge follows the real point, the material \u2014 the point through the lens.
  vec2 edgePoint = v_uv * size;
  vec2 P = lensPoint(edgePoint);
  vec2 uv = P / size;

  // Metal turned on a lathe: thin rings from the centre, filtered away where they would shimmer.
  vec2 cardPosition = vec2((uv.x - 0.5) * 2.0, (0.5 - uv.y) * 2.0 * size.y / size.x);
  float radius = length(cardPosition);
  vec2 radial = radius > 0.0001 ? cardPosition / radius : vec2(1, 0);
  vec2 tangent = vec2(-radial.y, radial.x);
  float ringIndex = floor(radius * 117.0);
  float footprint = length(vec2(dFdx(radius), dFdy(radius))) * 0.65;
  float ringFilter = 1.0 - smoothstep(0.35, 1.10, footprint * 180.0);
  float waveFilter = 1.0 - smoothstep(1.15, 3.10, footprint * 560.0);
  float fine = mix(0.5, hash(ringIndex), ringFilter) + 0.35 * sin(radius * 364.0 + hash(ringIndex * 0.37) * 6.2831853) * waveFilter;
  float radialFinish = (fine - 0.5) * 0.025 * smoothstep(0.018, 0.090, radius);

  // The base, in linear light: deep blue, a little lighter towards the bottom right, with the brushing and the grain.
  float colorBlend = smoothstep(0.0, 1.0, 0.30 + uv.y * 0.50 + uv.x * 0.18);
  vec3 color = mix(vec3(0.025, 0.140, 0.885), vec3(0.038, 0.180, 0.955), colorBlend);
  float brushed = texture(u_noise, uv * vec2(1.4, 8.0)).r;
  float medium = texture(u_noise, uv * vec2(4.0, 3.0)).r;
  // * the noise about its middle
  float brushedOff = brushed - 0.5, mediumOff = medium - 0.5, grainOff = texture(u_noise, uv * vec2(19.0, 13.0)).r - 0.5;
  color *= 1.0 + radialFinish * 0.48 + brushedOff * 0.035 + mediumOff * 0.035 + grainOff * 0.018;

  // The studio light: the rings reflect it in a soft wedge through the centre, along the card's diagonal at rest;
  // the tilt turns it by up to a quarter turn.
  vec2 nt = clamp(vec2(u_highlightTilt.y / 0.24, u_highlightTilt.x / 0.17), vec2(-1), vec2(1));
  vec2 rest = normalize(vec2(1.0, -size.y / size.x));
  vec2 restAcross = vec2(-rest.y, rest.x);
  float turn = clamp(dot(-nt, restAcross) / max(abs(restAcross.y), 0.0001), -1.0, 1.0) * PI * 0.5;
  vec2 key = vec2(rest.x * cos(turn) - rest.y * sin(turn), rest.x * sin(turn) + rest.y * cos(turn));
  float alignment = dot(tangent, key);
  float roughness = clamp(0.20 + radialFinish * 0.18 + brushedOff * 0.025 + mediumOff * 0.025, 0.13, 0.30);
  float wedgeWidth = mix(0.30, 0.44, (roughness - 0.13) / 0.17);
  // * a gaussian of the wedge's width for the core, a wider one for the halo
  float core = bell(alignment / (wedgeWidth * sqrt(2.0)));
  float halo = bell(alignment / (wedgeWidth * 1.70 * sqrt(2.0)));
  // * it fades towards the very centre, where the rings converge
  float centre = clamp(radius / 0.275, 0.0, 1.0);
  centre = centre * centre * centre * (centre * (centre * 6.0 - 15.0) + 10.0);
  float lobe = mix(0.72, 1.0, 0.5 + 0.5 * dot(radial, key));
  float reflection = mix(core, halo, 0.42) * mix(0.10, 1.0, centre) * lobe;
  float fibres = smoothstep(0.47, 0.86, brushed) * 0.58 + smoothstep(0.56, 0.91, medium) * 0.42;
  float rings = clamp(0.78 + radialFinish * 2.4 + fibres * 0.28, 0.42, 1.30);
  color += vec3(0.090, 0.565, 0.965) * reflection * rings * 0.32;

  // Stars \u2014 white in soft light, only inside the reflection, and slightly deeper than the face; the brightest sparkle.
  vec2 parallax = vec2(clamp(u_surfaceTilt.y / 0.24, -1.0, 1.0), -clamp(u_surfaceTilt.x / 0.17, -1.0, 1.0)) * 4.0 / size;
  vec4 star = texture(u_stars, uv + parallax);
  float twinkle = 0.6 + 0.4 * sin(u_time * 1.7 + star.g * 6.2831853);
  float starAlpha = 0.5 * star.a * (0.72 + 0.28 * colorBlend) * twinkle * smoothstep(0.16, 0.58, reflection);
  color = mix(color, softLightWhite(color), starAlpha);
  vec3 spark = vec3(0.55, 0.8, 1.0) * starAlpha * starAlpha * (0.4 + 0.4 * colorBlend);

  color += grainOff * 0.014;
  // * the lower edge in shade
  color *= 1.0 - 0.14 * smoothstep(0.965, 1.0, uv.y);

  vec2 pc = edgePoint - halfSize;
  float d = roundRect(pc, halfSize, RADIUS);
  // The face's bevel catches light from above and to the left, at rest too: it is what shows the card's thickness
  // while nothing tilts it.
  float band = smoothstep(-1.1, -0.35, d);
  if (band > 0.0) {
    vec2 n = roundRectNormal(pc, halfSize, RADIUS);
    vec2 light = normalize(vec2(-0.45 - 0.9 * surface.x, -0.9 + 0.7 * surface.y));
    color += vec3(0.10, 0.36, 0.85) * band * (0.03 + 0.26 * max(dot(n, light), 0.0));
  }

  vec3 screen = saturated(linearToSrgb(color + spark));

  // The QR chip: its box at the inline end is the iOS chip's whole box, in the same points.
  if (u_chip.x > 0.0) {
    vec4 chip = qrChip(P - vec2(u_chipX, CHIP_Y) + vec2(268.5, 82.0), surface, u_chip.y) * u_chip.x;
    screen = screen * (1.0 - chip.a) + chip.rgb;
  }

  float coverage = inside(d, max(0.5 * fwidth(d), 0.001));
  fragColor = vec4(clamp(screen, 0.0, 1.0) * coverage, coverage);
}`,Y=class e{constructor(e){this.canvas=e;let t=oe(e,{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,powerPreference:`high-performance`});this.gl=t;try{this.setup(t)}catch(e){throw k(t),e}}setup(e){this.program=I(e,J,me),this.u=F(e,this.program),this.vao=e.createVertexArray();let t=(t,n,r)=>{let i=e.createTexture();return e.activeTexture(e.TEXTURE0+t),e.bindTexture(e.TEXTURE_2D,i),n(),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,r),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,r),i};e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),this.stars=t(0,()=>e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,G()),e.CLAMP_TO_EDGE);let n=K();e.pixelStorei(e.UNPACK_ALIGNMENT,1),this.noise=t(1,()=>e.texImage2D(e.TEXTURE_2D,0,e.R8,n.size,n.size,0,e.RED,e.UNSIGNED_BYTE,n.data),e.REPEAT),this.qr=t(2,()=>e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,pe()),e.CLAMP_TO_EDGE),this.hull=new Float32Array(96)}setSize(t,n,r){let i=e.padding;this.cardWidth=t,this.cardHeight=n,this.pixelRatio=r;let a=Math.round((t+i*2)*r),o=Math.round((n+i*2)*r);(this.canvas.width!==a||this.canvas.height!==o)&&(this.canvas.width=a,this.canvas.height=o)}slices(t){let n=0;for(let e=0;e<4;e++){let r=t.front[e],i=t.back[e],a=(r[0]/r[3]-i[0]/i[3])*.5*this.canvas.width,o=(r[1]/r[3]-i[1]/i[3])*.5*this.canvas.height;n=Math.max(n,Math.hypot(a,o))}return n<=.35?0:Math.min(e.maxSlices,Math.ceil(n)+1)}render({time:e,highlightTilt:t,surfaceTilt:n,slab:r,lens:i,chip:a,chipX:o}){let s=this.gl,c=this.u;if(!s)return;s.viewport(0,0,this.canvas.width,this.canvas.height),s.clearColor(0,0,0,0),s.clear(s.COLOR_BUFFER_BIT),s.useProgram(this.program),s.enable(s.BLEND),s.blendFunc(s.ONE,s.ONE_MINUS_SRC_ALPHA);let l=this.slices(r);if(s.uniform4fv(c[`u_front[0]`],r.front.flat()),s.uniform4fv(c[`u_back[0]`],r.back.flat()),s.uniform1i(c.u_slices,l),s.uniform4f(c.u_aa,this.canvas.width,this.canvas.height,this.cardWidth*this.pixelRatio,this.cardHeight*this.pixelRatio),s.uniform1f(c.u_time,e),s.uniform2f(c.u_highlightTilt,t[0],t[1]),s.uniform2f(c.u_surfaceTilt,n[0],n[1]),s.uniform2f(c.u_size,M.width,M.height),s.uniform2f(c.u_chip,a?a[0]:1,a?a[1]:0),s.uniform1f(c.u_chipX,o),s.uniform1i(c.u_stars,0),s.uniform1i(c.u_noise,1),s.uniform1i(c.u_qr,2),i&&i.hull.length>2&&i.strength>.001){let e=i.hull,t=Math.min(48,e.length);for(let n=0;n<t;n++){let r=e[Math.floor(n*e.length/t)];this.hull[n*2]=r[0],this.hull[n*2+1]=r[1]}s.uniform2fv(c[`u_hull[0]`],this.hull),s.uniform1i(c.u_lensCount,t),s.uniform2f(c.u_lensCenter,i.center[0],i.center[1]),s.uniform1f(c.u_lensStrength,Math.min(1,i.strength)),s.uniform1f(c.u_lensSpin,i.spin)}else s.uniform1i(c.u_lensCount,0),s.uniform1f(c.u_lensStrength,0);s.bindVertexArray(this.vao),l&&(s.uniform1i(c.u_edge,1),s.drawArraysInstanced(s.TRIANGLE_STRIP,0,10,l)),s.uniform1i(c.u_edge,0),s.drawArrays(s.TRIANGLE_STRIP,0,4),s.bindVertexArray(null)}destroy(){this.gl&&(k(this.gl),this.gl=null)}};q=Y,q.padding=56,q.maxSlices=24;var he=e(R()),X=.2,Z=.3,Q=.9,$=.6,ge=.16,_e=2*Math.PI/26,ve=.12,ye=e=>[.013*Math.sin(e*.5),.022*Math.sin(e*.37+1.6)],be=class{constructor(e){this.destroyed=!1,this.mirrored=!1,this.tiltHeld=!1,this.root=e.root,this.bgCanvas=e.background,this.face=e.face,this.fold=e.fold,this.design=e.design,this.shadow=e.shadow,this.gemCanvas=e.gem,this.balanceRow=e.balance,this.amountRun=e.amount,this.fractionRun=e.fraction,this.runs=[e.amount,e.fraction,e.currency],this.fiat=e.fiat,this.background=new Y(this.bgCanvas);try{this.gem=new se(this.gemCanvas,{appearance:ce.white,widthPoints:M.gemWidth,rotationSpeed:_e,dragGrow:2.6,growDamping:.62,releaseDecay:1.1})}catch(e){throw this.background.destroy(),e}this.outline=te().outline,this.gyro=[0,0],this.pan=[0,0],this.hover=[0,0],this.gemRoll=0,this.lastGemYaw=null,this.gemRate=0,this.panTilt=0,this.isPanning=!1,this.card=[0,0],this.depth=[0,0];let t=ye(0);this.idle=t,this.highlight=[t[0],t[1]],this.scale=1,this.targetScale=1,this.elapsed=0,this.lastTime=null,this.fitScale=1,this.gemScale=1,this.width=0,this.height=0,this.collapse=0,this.scrollPitch=0,this.chip=[1,0],this.cardMatrix=D.identity(),this.pressedGem=!1,this.listenerSetter=new l,this.placeGem(),this.bindGestures(),this.bindMotion(),this.observeSize()}observeSize(){let e=()=>{if(this.destroyed)return;let e=this.root.clientWidth;if(!e)return;this.width=e,this.height=e*M.height/M.width,this.s=e/M.width,this.root.style.height=`${this.height}px`,this.root.style.setProperty(`--fold-camera`,`${650*e/361}px`),this.design.style.transform=`scale(${this.s})`,this.shadow.style.borderRadius=`${M.radius*this.s}px`;let t=le();this.pixelRatio=t,this.background.setSize(this.width,this.height,t);let n=Y.padding;Object.assign(this.bgCanvas.style,{left:`${-n}px`,top:`${-n}px`,width:`${this.width+n*2}px`,height:`${this.height+n*2}px`}),this.gem.setSize(M.gemCanvas,t*this.s),this.gem.dragScale=M.gemCanvas*this.s,this.drawBalanceText()},t=new ResizeObserver(e);t.observe(this.root),this.listenerSetter.addCleanup(()=>t.disconnect()),e(),s().document.fonts?.ready.then(()=>{this.destroyed||this.drawBalanceText()})}placeGem(){let e=M.gemCanvas,[t,n]=this.gemCenter();Object.assign(this.gemCanvas.style,{width:`${e}px`,height:`${e}px`,left:`${t-e/2}px`,top:`${n-e/2}px`})}gemCenter(){return ie(this.mirrored)}holdTilt(e){this.tiltHeld=e}setMirrored(e){this.mirrored!==e&&(this.mirrored=e,this.placeGem(),this.stillFrame=void 0,this.destroyed||this.drawBalanceText())}drawBalanceText(){let e=M.gemCanvas,t=(this.pixelRatio||2)*(this.s||1),n=this.textCanvas||(this.textCanvas=document.createElement(`canvas`));n.width=Math.round(e*t),n.height=Math.round(e*t);let r=n.getContext(`2d`);if(!r)return;r.setTransform(t,0,0,t,0,0),r.clearRect(0,0,e,e);let[i,a]=this.gemCenter(),o=i-e/2,s=a-e/2,c=null;for(let e of this.runs){let t=getComputedStyle(e),n=e.textContent??``;r.font=`${t.fontWeight} ${t.fontSize} ${t.fontFamily}`,r.fillStyle=t.color,r.textBaseline=`alphabetic`;let i=r.measureText(n),{x:a,y:l}=L(e,this.design);c===null&&(c=l+i.fontBoundingBoxAscent),r.fillText(n,a-o,c-s)}this.gem.setText(n)}setBalance(e){let t=(0,he.default)(e);this.balance?.equals(t)||(this.balance=t,this.shownBalance===void 0?(this.shownBalance=t,this.showBalance(t)):_.isAvailable(`motion`)?this.count={from:this.shownBalance,to:t,start:A.now()}:(this.count={from:t,to:t,start:0},this.endCount()))}endCount(){let e=this.count;e&&(this.count=null,this.shownBalance=e.to,this.showBalance(e.to),this.balanceRow.style.transform=``,this.drawBalanceText())}setFiatFormatter(e){this.fiatFormatter=e,this.shownBalance!==void 0&&this.showBalance(this.shownBalance)}setBalanceFormatter(e){this.balanceFormatter=e,this.shownBalance!==void 0&&(this.showBalance(this.shownBalance),this.count||this.drawBalanceText())}showBalance(e){let t=e.toString();if(this.balanceFormatter){let{whole:e,fraction:n}=this.balanceFormatter(t);this.amountRun.textContent=e,this.fractionRun.textContent=n}this.fiat.textContent=this.fiatFormatter?.(t)??``}stepBalance(e){let t=this.count;if(!t)return;let n=Math.min(1,(e-t.start)/1),r=Math.round((1-(1-n)**3)*1e6),i=n>=1?t.to:t.from.add(t.to.subtract(t.from).multiply(r).divide(1e6));this.shownBalance=i,this.showBalance(i);let a=n>=1?0:Math.sin(Math.PI*Math.min(1,n/.55))*(1-n)*.06;this.balanceRow.style.transform=a?`scale(${1-a})`:``,n>=1&&(this.count=null,this.drawBalanceText())}designPoint(e){let t=this.root.getBoundingClientRect();return[(e.clientX-t.left)/this.s,(e.clientY-t.top)/this.s]}gemHit(e){if(this.collapse>0)return!1;let[t,n]=this.gemCenter(),r=t+this.nudge(),i=n+.71;return Math.hypot(e[0]-r,e[1]-i)<=M.gemHitRadius}bindGestures(){let e=this.root,t=this.listenerSetter.add(e),n=null,r=null,i=null;t(`pointermove`,t=>{n||(e.style.cursor=_.isAvailable(`motion`)&&this.gemHit(this.designPoint(t))?`grab`:``)}),t(`pointerdown`,t=>{if(n||this.tiltHeld||t.pointerType===`mouse`&&t.button!==0)return;if(!_.isAvailable(`motion`)){this.pressedGem=!1;return}this.requestGyro();try{e.setPointerCapture(t.pointerId)}catch{}let a=A.now();r=[t.clientX,t.clientY],i=new z(t,a),this.pressedGem=this.gemHit(this.designPoint(t)),this.pressedGem?(n=`gem`,e.style.cursor=`grabbing`,this.gem.beginDrag(a)):(n=`card`,this.isPanning=!0,this.targetScale=1.01),t.preventDefault()}),t(`pointermove`,e=>{if(!n)return;let t=A.now();if(n===`gem`){if(!i)return;let[n,r]=i.move(e,t);this.gem.drag(n,r,t)}else if(r){let t=240*Math.max(this.width/361,.01);this.pan[1]=O((e.clientX-r[0])/t*Z,Z),this.pan[0]=O(-(e.clientY-r[1])/t*X,X)}});let a=t=>{if(!n)return;let r=A.now();if(n===`gem`){if(i){let n=this.gemCenter()[0]+this.nudge(),a=i.isTap(t,r)&&_.isAvailable(`motion`)?this.designPoint(t)[0]<n?-1:1:void 0;this.gem.endDrag(i.velocity(t,r),r,t.type===`pointercancel`,a),e.style.cursor=`grab`}}else this.isPanning=!1,this.targetScale=1;n=null};t(`pointerup`,a),t(`pointercancel`,a);let o=(e,t,n)=>{this.listenerSetter.addCleanup(c(e=>e,e,t,n))};o(`pointermove`,e=>{if(n||e.pointerType===`touch`)return;if(!_.isAvailable(`motion`)){this.hover=[0,0];return}let t=this.root.getBoundingClientRect();if(!t.width)return;let r=(e.clientX-t.left)/t.width*2-1,i=(e.clientY-t.top)/t.height*2-1;this.hover=[-.6*X*i/Math.hypot(1,i),$*Z*r/Math.hypot(1,r)]},{passive:!0}),this.listenerSetter.addCleanup(c(e=>e.document.documentElement,`pointerleave`,()=>this.hover=[0,0])),o(`blur`,()=>this.hover=[0,0])}bindMotion(){this.baseAttitude=null,this.onOrientation=e=>{if(e.beta==null||e.gamma==null)return;let t=e.beta*Math.PI/180,n=e.gamma*Math.PI/180;this.baseAttitude?(this.gyro[0]=O(-(t-this.baseAttitude[0])*Q,X*.85),this.gyro[1]=O((n-this.baseAttitude[1])*Q,Z*.8)):this.baseAttitude=[t,n]},typeof DeviceOrientationEvent<`u`&&!DeviceOrientationEvent.requestPermission&&this.listenDeviceOrientation(),this.listenerSetter.addCleanup(c(e=>e.document,`visibilitychange`,()=>{this.baseAttitude=null,this.gyro=[0,0],this.resetClock()}))}listenDeviceOrientation(){this.listenerSetter.addCleanup(c(e=>e,`deviceorientation`,this.onOrientation))}requestGyro(){if(this.gyroAsked||typeof DeviceOrientationEvent>`u`)return;let e=DeviceOrientationEvent;e.requestPermission&&(this.gyroAsked=!0,e.requestPermission().then(e=>{e===`granted`&&!this.destroyed&&this.listenDeviceOrientation()}).catch(()=>{}))}resetClock(){this.lastTime=null,this.gem.resetClock()}nudge(){let e=M.gemWidth*this.gem.pose.grow/2*1.1*this.gemScale,t=Math.max(0,e+14*M.width/361-M.gemCenter[0]);return this.mirrored?-t:t}frame(e){if(this.destroyed||!this.width)return;if(!_.isAvailable(`motion`)){this.frameStill(e);return}this.stillFrame=void 0;let t=Math.min(Math.max(this.lastTime===null?0:e-this.lastTime,0),1/30);if(this.lastTime=e,this.elapsed+=t,this.stepBalance(e),!this.isPanning){let e=Math.exp(-t*4);this.pan[0]*=e,this.pan[1]*=e}this.idle=ye(this.elapsed);let n=this.gem.pose.yaw;if(this.lastGemYaw!==null&&t>0){let e=n-this.lastGemYaw;e=Math.atan2(Math.sin(e),Math.cos(e)),this.gemRate+=(e/t-this.gemRate)*Math.min(1,t*3)}this.lastGemYaw=n;let r=this.gemRate-_e*(this.gemRate>=0?1:-1),i=O(.006*(Math.abs(this.gemRate)>_e*1.5?r:0),Z*.18);this.gemRoll+=(i-this.gemRoll)*(1-Math.exp(-t*2.5));let a=Math.min(1,Math.hypot(this.pan[0]/X,this.pan[1]/Z));this.panTilt+=(a-this.panTilt)*(1-Math.exp(-t*8));let o=this.tiltHeld,s=o?0:this.gemRoll,[c,l]=o?[0,0]:this.hover,[u,d]=o?[0,0]:this.pan,f=u+c,p=d+l,[m,h]=o?[0,0]:this.gyro,[g,v]=this.idle,y=[O(f,X),O(p+s,Z)],b=[O(m+f,.23),O(h+p+s,.32999999999999996)],x=[O(m+f+g,.23),O(h+p+s+v,.32999999999999996)],S=1-Math.exp(-t*8);for(let e=0;e<2;e++)this.card[e]+=(y[e]-this.card[e])*S,this.depth[e]+=(b[e]-this.depth[e])*S,this.highlight[e]+=(x[e]-this.highlight[e])*S;this.scale+=(this.targetScale-this.scale)*(1-Math.exp(-t*12)),this.render(e)}frameStill(e){let t=[this.width,this.pixelRatio,this.collapse,this.scrollPitch,this.chip[0],this.chip[1],this.mirrored].join();t!==this.stillFrame&&(this.stillFrame=t,this.endCount(),this.lastTime=null,this.pan=[0,0],this.hover=[0,0],this.card=[0,0],this.depth=[0,0],this.idle=ye(this.elapsed),this.highlight=[this.idle[0],this.idle[1]],this.scale=this.targetScale=1,this.panTilt=this.gemRoll=this.gemRate=0,this.gem.resetClock(),this.render(e))}perspective(e,t){let n=this.width/361,r=D.identity();return r[11]=-1/(650*n),r=D.translate(r,-this.card[1]*3*n,this.card[0]*2.5*n),r=D.scale(r,t,t),r=D.rotate(r,e,1,0,0),r=D.rotate(r,this.card[1],0,1,0),r=D.rotate(r,this.card[1]*.05,0,0,1),r}project(e,t,n,r=0){let i=this.width/2,a=this.height/2,o=e-i,s=t-a,c=o*n[0]+s*n[4]+r*n[8]+n[12],l=o*n[1]+s*n[5]+r*n[9]+n[13],u=o*n[3]+s*n[7]+r*n[11]+n[15];return Math.abs(u)<1e-4&&(u=1e-4),[i+c/u,a+l/u,u]}edgeShift(e,t){let n=-M.thickness*this.s*this.scale,r=D.rotate(D.identity(),e,1,0,0);return r=D.rotate(r,t,0,1,0),[n*r[8],n*r[9]]}quad(e,t){let n=Y.padding,r=this.width+n*2,i=this.height+n*2,a=(a,o)=>{let s=this.project(a,o,e),c=(s[0]+t[0]+n)/r*2-1,l=1-(s[1]+t[1]+n)/i*2;return[c*s[2],l*s[2],0,s[2]]},o=this.width,s=this.height;return[a(0,s),a(o,s),a(0,0),a(o,0)]}setScroll(e,t){this.collapse=E(e),this.scrollPitch=E(t)}setChip(e,t){this.chip=[e,t]}setGemMirror(e){this.gemMirror=e?.getContext(`2d`)??null,e&&(e.width=this.gemCanvas.width,e.height=this.gemCanvas.height)}render(e){let t=this.collapse,n=O(this.card[0],X),r=n,i=this.scale,a=this.card[1],o=this.perspective(r,i);this.fitScale=1;let s=this.edgeShift(r,a),c=this.width/2,l=0;for(let[e,t]of[[0,0],[this.width,0],[0,this.height],[this.width,this.height]]){let n=this.project(e,t,o)[0];l=Math.max(l,Math.abs(n-c),Math.abs(n+s[0]-c))}l>c&&(this.fitScale=c/l,o=D.concat(o,D.scaling(this.fitScale,this.fitScale,1))),this.cardMatrix=o,this.projectedBottom=Math.max(...[[0,this.height],[this.width,this.height]].map(([e,t])=>this.project(e,t,o)[1]))+Math.max(0,s[1]*this.fitScale);let u=this.panTilt;this.gemScale=1+.16*u*u*(3-2*u);let d=this.nudge();this.gemCanvas.style.transform=`translate(${d}px, 0) scale(${this.gemScale})`;let f=D.css(o);this.face.style.transform=f,this.shadow.style.transform=f;let p=Math.max(0,Math.min(1,(this.scale-1)/.02)),m=Math.sin(Math.PI*t);this.shadow.style.opacity=String(Math.max(ge*P(p),ve*m*m));let h=1-Math.min(1,t*8);this.gem.style.tilt=-n*1.1*h,this.gem.style.lean=a*1.1*h;let g=this.lens(d),_=[s[0]*this.fitScale,s[1]*this.fitScale],v=.75,y=P(Math.min(1,this.scrollPitch/.64))*X;if(this.background.render({time:this.elapsed,highlightTilt:[O(this.highlight[0]+y,.23)+this.idle[0]*v,this.highlight[1]+this.idle[1]*v],surfaceTilt:[O(this.depth[0],.23),this.depth[1]],slab:{front:this.quad(o,[0,0]),back:this.quad(o,_)},lens:g&&g.card,chip:this.chip,chipX:j(this.mirrored)}),this.gem.setLens(g&&g.gem),this.gem.render(e),this.gemMirror){let e=this.gemMirror.canvas;(e.width!==this.gemCanvas.width||e.height!==this.gemCanvas.height)&&(e.width=this.gemCanvas.width,e.height=this.gemCanvas.height),this.gemMirror.clearRect(0,0,e.width,e.height),this.gemMirror.drawImage(this.gemCanvas,0,0)}}lens(e){let t=this.gem.pose,n=(t.grow-1)/(this.gem.style.dragGrow-1);if(n<=.002)return null;let r=T(this.outline,t.yaw,t.pitch,M.gemWidth*t.grow/2*.96);r.length>48&&(r=r.filter((e,t)=>t%Math.ceil(r.length/48)===0));let i=this.gemScale,[a,o]=this.gemCenter(),s=[a+e,o],c=M.gemCanvas/2;return{card:{center:s,hull:r.map(e=>[s[0]+e[0]*i,s[1]+e[1]*i]),strength:n,spin:t.yaw},gem:{center:[c,c],hull:r.map(e=>[c+e[0],c+e[1]]),strength:n,spin:t.yaw,textScale:i,textShift:e}}}destroy(){this.destroyed||(this.destroyed=!0,this.listenerSetter.removeAll(),this.count=null,this.gem.destroy(),this.background.destroy())}},xe=f(`<canvas>`),Se=f(`<div hidden aria-hidden=true><div><div><div></div><span><span></span><span></span><span>GRAM</span></span></div><div dir=ltr>`),Ce=f(`<div role=group><div><div></div><canvas aria-hidden=true></canvas><div><div><span aria-hidden=true><svg><path transform="translate(0 1)"></path><path></path></svg></span><div></div><div><span></span><span><span></span><span></span><span>GRAM</span></span></div><div><span dir=ltr></span></div><div><span dir=auto></span></div><span class=sr-only></span><div><span dir=ltr></span></div><div><canvas aria-hidden=true>`),we=f(`<br>`);function Te(e,t,n){return t?B(e,t,n,e===`0`?0:void 0):``}function Ee(e){let s,c,l,f,S,T,E,te,D,O,k,A,j,P,F,I,oe,se,ce,[le,L]=o(!_.isAvailable(`animations`)),R,z=e=>e||`\u2014`,B=e.balanceParts??ue,de=()=>{let{whole:t,fraction:n}=B(e.balance());A.textContent=t,j.textContent=n,I.textContent=z(Te(e.balance(),e.fiatPerGram(),e.currency()))},U,W,G,K,pe,q,J,me,Y,he,X=(()=>{var e=Se(),t=e.firstChild,i=t.firstChild,o=i.firstChild,s=o.nextSibling,c=s.firstChild,l=c.nextSibling,u=l.nextSibling,d=i.nextSibling,f=U;typeof f==`function`?r(f,e):U=e;var g=W;typeof g==`function`?r(g,t):W=t;var _=G;typeof _==`function`?r(_,i):G=i;var y=K;typeof y==`function`?r(y,o):K=o,x(o,a(n,{get when(){return!le()},get fallback(){return a(h,{icon:`gram_filled`,get class(){return H.cardGemFallback}})},get children(){var e=xe(),t=pe;return typeof t==`function`?r(t,e):pe=e,p(()=>v(e,H.flightGem)),e}}));var b=q;typeof b==`function`?r(b,s):q=s;var S=J;typeof S==`function`?r(S,c):J=c;var C=me;typeof C==`function`?r(C,l):me=l;var ee=Y;typeof ee==`function`?r(ee,u):Y=u;var w=he;return typeof w==`function`?r(w,d):he=d,p(n=>{var r=H.flight,a=H.flightGroup,c=H.flightPrimary,f=H.flightIcon,p=m(H.cardAmount,H.flightText),h=H.cardFraction,g=H.cardCurrency,_=m(H.cardFiatText,H.flightSecondary);return r!==n.e&&v(e,n.e=r),a!==n.t&&v(t,n.t=a),c!==n.a&&v(i,n.a=c),f!==n.o&&v(o,n.o=f),p!==n.i&&v(s,n.i=p),h!==n.n&&v(l,n.n=h),g!==n.s&&v(u,n.s=g),_!==n.h&&v(d,n.h=_),n},{e:void 0,t:void 0,a:void 0,o:void 0,i:void 0,n:void 0,s:void 0,h:void 0}),e})(),Z,Q=()=>{if(!s.clientWidth)return;let e=b.getIsRTL()?M.width-D.offsetLeft:D.offsetLeft+D.offsetWidth;ce.style.visibility=e>N.x-(Z?20:0)?`hidden`:``};t(()=>{if(!le())try{R=new be({root:s,fold:c,shadow:l,background:f,face:S,design:T,gem:te,balance:D,amount:A,fraction:j,currency:P,fiat:I}),R.setMirrored(b.getIsRTL())}catch(e){console.warn(`wallet: flat card, no WebGL2`,e),L(!0)}d(g(b.isRTL,e=>{let t=ne(()=>{R?R.setMirrored(e):Q(),Z?.measure(),Z?.update()});u(t)},{defer:!0}));let t=e.scroller?.(),n=e.header?.(),r=e.overlay?.(),i=e.room?.();if(t&&n&&r&&i){r.append(X);let e=new ae({scroller:t,room:i,card:{root:s,fold:c,shadow:l,shading:E,design:T,balance:D,gemSlot:O,gemClip:k,amount:A,fraction:j,currency:P,fiat:F,details:[oe,se,ce],card:R},flight:{root:U,group:W,primary:G,icon:K,gem:R?pe:void 0,text:q,amount:J,fraction:me,currency:Y,secondary:he},header:n});Z=e,u(()=>{e.destroy(),X.remove()})}if(e.onReady?.({root:s,scroll:Z,gem:()=>{let e=s.offsetWidth/M.width,[t,n]=R?R.gemCenter():ie(b.getIsRTL());return{x:t*e,y:n*e,width:M.gemWidth*e}},holdTilt:e=>R?.holdTilt(e)}),!R){let e=new ResizeObserver(()=>{s.clientWidth&&(T.style.transform=`scale(${s.clientWidth/M.width})`,Q())});e.observe(s),e.observe(D),u(()=>e.disconnect()),d(()=>{de(),Z?.syncText(),Q()});return}let a=R;a.setBalanceFormatter(B),d(g(e.balance,e=>a.setBalance(e))),d(()=>{let t=e.fiatPerGram(),n=e.currency();a.setFiatFormatter(e=>z(Te(e,t,n)))});let o=re({frame:e=>{a.frame(e),Z?.isFlying&&(Z.syncText(),Z.onCardFrame())},isVisible:e.visible,element:f,onHidden:()=>a.resetClock()});u(()=>{o(),a.destroy()})});let $,ge=e=>{$=[e.clientX,e.clientY]},_e=t=>{R?.pressedGem||$&&Math.hypot(t.clientX-$[0],t.clientY-$[1])>6||e.onClick?.(t)},ve=()=>V(e.address()||``,6);return(()=>{var t=Ce(),n=t.firstChild,o=n.firstChild,u=o.nextSibling,d=u.nextSibling,g=d.firstChild,_=g.firstChild,ne=_.firstChild,re=ne.firstChild,M=re.nextSibling,ie=_.nextSibling,ae=ie.nextSibling,L=ae.firstChild,R=L.nextSibling,z=R.firstChild,ue=z.nextSibling,B=ue.nextSibling,V=ae.nextSibling,de=V.firstChild,U=V.nextSibling,W=U.firstChild,G=U.nextSibling,K=G.nextSibling,pe=K.firstChild,q=K.nextSibling,J=q.firstChild;t.$$click=_e,t.$$pointerdown=ge;var me=s;typeof me==`function`?r(me,t):s=t;var Y=c;typeof Y==`function`?r(Y,n):c=n;var he=l;typeof he==`function`?r(he,o):l=o;var X=f;typeof X==`function`?r(X,u):f=u;var Z=S;typeof Z==`function`?r(Z,d):S=d;var Q=T;typeof Q==`function`?r(Q,g):T=g;var $=ce;typeof $==`function`?r($,_):ce=_,C(re,`d`,fe),C(M,`d`,fe);var ye=E;typeof ye==`function`?r(ye,ie):E=ie;var be=D;typeof be==`function`?r(be,ae):D=ae;var xe=O;typeof xe==`function`?r(xe,L):O=L,x(L,a(h,{icon:`gram_filled`,get class(){return H.cardGemFallback}}));var Se=A;typeof Se==`function`?r(Se,z):A=z;var Te=j;typeof Te==`function`?r(Te,ue):j=ue;var Ee=P;typeof Ee==`function`?r(Ee,B):P=B;var De=F;typeof De==`function`?r(De,V):F=V;var Oe=I;typeof Oe==`function`?r(Oe,de):I=de;var ke=oe;typeof ke==`function`?r(ke,U):oe=U,x(W,()=>e.name()),x(G,()=>ee(`Wallet.Card.Address`));var Ae=se;typeof Ae==`function`?r(Ae,K):se=K,x(pe,a(i,{get each(){return ve()},children:(e,t)=>[y(()=>y(()=>t()>0)()&&we()),e]}));var je=k;typeof je==`function`?r(je,q):k=q;var Me=te;return typeof Me==`function`?r(Me,J):te=J,p(e=>{var r=m(H.card,le()&&H.cardFlat),i=b.format(`Wallet.Card.Name`,!0),a=H.cardFold,s=H.cardShadow,c=H.cardBackground,l=H.cardFace,f=H.cardDesign,p=H.cardChip,h=N.x+`px`,y=N.y+`px`,x=N.width+`px`,S=N.height+`px`,ee=`0 0 ${N.width} ${N.height}`,T=H.cardChipLip,E=H.cardShading,te=H.cardBalance,D=H.cardGemSlot,O=H.cardAmount,k=H.cardFraction,A=H.cardCurrency,j=m(H.cardFiat,H.cardFiatText),M=H.cardName,P=H.cardAddress,F=H.cardGemClip,I=H.cardGem;return r!==e.e&&v(t,e.e=r),i!==e.t&&C(t,`aria-label`,e.t=i),a!==e.a&&v(n,e.a=a),s!==e.o&&v(o,e.o=s),c!==e.i&&v(u,e.i=c),l!==e.n&&v(d,e.n=l),f!==e.s&&v(g,e.s=f),p!==e.h&&v(_,e.h=p),h!==e.r&&w(_,`inset-inline-start`,e.r=h),y!==e.d&&w(_,`top`,e.d=y),x!==e.l&&w(_,`width`,e.l=x),S!==e.u&&w(_,`height`,e.u=S),ee!==e.c&&C(ne,`viewBox`,e.c=ee),T!==e.w&&C(re,`class`,e.w=T),E!==e.m&&v(ie,e.m=E),te!==e.f&&v(ae,e.f=te),D!==e.y&&v(L,e.y=D),O!==e.g&&v(R,e.g=O),k!==e.p&&v(ue,e.p=k),A!==e.b&&v(B,e.b=A),j!==e.T&&v(V,e.T=j),M!==e.A&&v(U,e.A=M),P!==e.O&&v(K,e.O=P),F!==e.I&&v(q,e.I=F),I!==e.S&&v(J,e.S=I),e},{e:void 0,t:void 0,a:void 0,o:void 0,i:void 0,n:void 0,s:void 0,h:void 0,r:void 0,d:void 0,l:void 0,u:void 0,c:void 0,w:void 0,m:void 0,f:void 0,y:void 0,g:void 0,p:void 0,b:void 0,T:void 0,A:void 0,O:void 0,I:void 0,S:void 0}),t})()}S([`pointerdown`,`click`]);export{Te as n,Ee as t};
//# sourceMappingURL=card-C3u7JIDu.js.map