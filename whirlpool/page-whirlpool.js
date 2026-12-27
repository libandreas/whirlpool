const whirlpoolScriptUrl = document.currentScript.src;
(async function(){
const ua=navigator.userAgent;
const platform=/Macintosh/.test(ua)?['https://cdn.simpleicons.org/apple/000000','Apple']:/Linux|X11/.test(ua)&&!/Android/.test(ua)?['https://img.icons8.com/color/48/linux--v1.png','Linux']:null;
if(platform)document.querySelectorAll('img[alt="Windows"]').forEach(img=>{if(img.closest('.pricing-cta')){img.src=platform[0];img.alt=platform[1];}});
const vortex=document.createElement('script');vortex.src=new URL('vortex.js',whirlpoolScriptUrl);document.body.append(vortex);
})().catch(console.error);
