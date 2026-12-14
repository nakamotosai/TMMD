(()=>{const values=new Map([['sr_lang','"zh"']]);
Object.defineProperty(window,"localStorage",{value:{getItem(k){return values.get(k)??null},setItem(k,v){values.set(k,""+v)},removeItem(k){values.delete(k)}}});
const listeners={};const marks={};
const mock=window.mock={calls:[],listeners,files:{"A.md":"# A\n\nalpha\n\nA 一起**看山**。\n\nalpha","B.md":"# B\n\nbeta","C.md":"# C\n\n文档"},intercept:{},menu:{},silenced:[]};
const fallbacks={
 get_md_default:{isTmmd:true},load_roots:[{id:"r1",name:"书库A",path:"D:\\Docs"}],
 system_effects_state:{transparency_enabled:true,high_contrast:false},
 update_check:null,update_prompt_gate:'ok',desktop_info:{version:"2.1.0"},pending_open:null,pick_save:null,allow_close:true,delete_file:true,
 update_download:'offline-simulation-only',update_install:true
};
const event={listen:async(n,fn)=>{listeners[n]=fn;return ()=>delete listeners[n]}};
const invoke=async(n,p={})=>{
 mock.calls.push({n,p});
 if(mock.intercept[n])return await mock.intercept[n](p);
 if(n==='list_md_tree')return {rootName:p.root,tree:Object.keys(mock.files).map(a=>({type:"file",name:a,path:a})),flat:[]};
 const key=(p.rel||p.path||'').split('\\').pop(), rev=key=>mock.files[key]==null?null:'r'+mock.files[key], format={encoding:'UTF-8',crlf:false};
 if(n==='read_text'||n==='open_path'){if(mock.files[key]==null)throw 'DOC_MISSING';return {raw:mock.files[key],revision:rev(key),format}}
 if(n==='document_revision')return rev(key);
 if(n==='copy_draft'){const name=key+'.copy.md';mock.files[name]=p.content;return {path:'D:\\Docs\\'+name,snapshot:{raw:p.content,revision:rev(name),format}}}
 if(n==='create_file'){if(key in mock.files)throw 'DUPLICATE_NAME';mock.files[key]=p.content;return true}
 if(['write_text','save_path','rename_file','delete_file'].includes(n)&&rev(key)!==p.expected) throw 'CONFLICT|'+key;
 if(n==='write_text'||n==='save_path'){mock.files[key]=p.content;return {revision:rev(key),format}}
 if(n==='rename_file'){mock.files[p.newRel]=mock.files[p.rel];delete mock.files[p.rel];return true}
 if(n==='delete_file'){delete mock.files[p.rel];return true}
 if(n==='export_file')return p.path;
 return fallbacks[n]??null;
};
window.__TAURI__={core:{invoke},event,app:{getVersion:async()=>'2.1.0'},webview:{getCurrentWebview:()=>({onDragDropEvent:f=>{mock.drop=f;return Promise.resolve()}})}};
window.addEventListener('error',e=>mock.silenced.push(e.message));window.addEventListener('unhandledrejection',e=>mock.silenced.push(String(e.reason)));
})();
