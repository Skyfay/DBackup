/**
 * Puts the theme the viewer picked on the document before it paints, from where next-themes keeps
 * it. It stands in the document itself, and the security headers allow it by its hash.
 */
export const THEME_SCRIPT = '(()=>{let t;try{t=localStorage.getItem("theme")}catch{}const d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light",e=document.documentElement;e.classList.add(d);e.style.colorScheme=d})()';
