/**
 * Runs before first paint (inlined in <head>) and switches the page from its static layout to the
 * flown one only when the visitor accepts motion and the browser can create a
 * hardware WebGL context (software renderers would crawl, so they get the static page).
 * Without it, or without JavaScript at all, every section is laid out and fully visible.
 */
export const MOTION_GATE_SCRIPT = `(function(){try{
if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
var c=document.createElement('canvas');
var o={failIfMajorPerformanceCaveat:true};
if(!(c.getContext('webgl2',o)||c.getContext('webgl',o)))return;
document.documentElement.dataset.motion='on';
}catch(e){}})();`;
