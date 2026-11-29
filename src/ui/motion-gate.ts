/**
 * Inlined in <head>: turns on the flown layout only with motion allowed and a hardware WebGL
 * context. Otherwise, or without JavaScript, the page stays static and fully visible.
 */
export const MOTION_GATE_SCRIPT = `(function(){try{
if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
var c=document.createElement('canvas');
var o={failIfMajorPerformanceCaveat:true};
if(!(c.getContext('webgl2',o)||c.getContext('webgl',o)))return;
document.documentElement.dataset.motion='on';
}catch(e){}})();`;
