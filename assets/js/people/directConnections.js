import { supabase, getSessionCached } from "../supabaseClient.js";
const $ = id => document.getElementById(id);
const states = ["directLoading","directAuth","directEmpty","directError","directResults"];
let rows = [];
function show(id){for(const key of states) $(key).hidden=key!==id;}
function initials(name){return (name||"?").trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]||"").join("").toUpperCase();}
function render(){
 const query=$("directSearch").value.trim().toLocaleLowerCase();
 const filtered=rows.filter(person=>(person.name||"").toLocaleLowerCase().includes(query));
 $("directNoResults").hidden=!(query&&filtered.length===0);
 $("directList").hidden=!!(query&&filtered.length===0);
 $("directList").replaceChildren(...filtered.map(person=>{
  const link=document.createElement("a");link.className="direct-person";link.href="/profile/"+encodeURIComponent(person.id)+"?from=people";
  const avatar=document.createElement(person.avatar_url?"img":"span");avatar.className="direct-avatar";
  if(person.avatar_url){avatar.src=person.avatar_url;avatar.alt="";avatar.loading="lazy";}else{avatar.setAttribute("aria-hidden","true");avatar.textContent=initials(person.name);}
  const copy=document.createElement("span");copy.className="direct-person-copy";
  const name=document.createElement("span");name.className="direct-name";name.textContent=person.name||"Nearify member";
  // The page already establishes that every row is a mutual Nearify connection.
  // Keep each result focused on the person's identity rather than repeating that label.
  copy.append(name);const arrow=document.createElement("span");arrow.className="direct-arrow";arrow.setAttribute("aria-hidden","true");arrow.textContent="›";link.append(avatar,copy,arrow);return link;
 }));
 $("directSearchStatus").textContent=query?filtered.length+(filtered.length===1?" person found":" people found"):rows.length+(rows.length===1?" connection":" connections");
}
async function load(){
 show("directLoading");
 try{
  const {data:{session}}=await getSessionCached();if(!session){show("directAuth");return;}
  const {data:own,error:ownError}=await supabase.from("profiles").select("id").eq("user_id",session.user.id).maybeSingle();if(ownError)throw ownError;
  if(!own?.id){rows=[];show("directEmpty");return;}
  const {data:edges,error:edgeError}=await supabase.from("connections").select("requester_profile_id,addressee_profile_id,updated_at").eq("status","accepted").or("requester_profile_id.eq."+own.id+",addressee_profile_id.eq."+own.id).order("updated_at",{ascending:false});
  if(edgeError)throw edgeError;
  const ids=[...new Set((edges||[]).map(edge=>edge.requester_profile_id===own.id?edge.addressee_profile_id:edge.requester_profile_id).filter(id=>id&&id!==own.id))];
  if(!ids.length){rows=[];show("directEmpty");return;}
  const {data:blocked,error:blockedError}=await supabase.from("connections").select("requester_profile_id,addressee_profile_id").eq("status","blocked").or("requester_profile_id.eq."+own.id+",addressee_profile_id.eq."+own.id);
  if(blockedError)throw blockedError;
  const blockedIds=new Set((blocked||[]).map(edge=>edge.requester_profile_id===own.id?edge.addressee_profile_id:edge.requester_profile_id));
  const visibleIds=ids.filter(id=>!blockedIds.has(id));if(!visibleIds.length){rows=[];show("directEmpty");return;}
  const {data:profiles,error:profileError}=await supabase.from("profiles").select("id,name,avatar_url").in("id",visibleIds);if(profileError)throw profileError;
  const byId=new Map((profiles||[]).map(profile=>[profile.id,profile]));
  rows=visibleIds.map(id=>byId.get(id)).filter(Boolean);rows.sort((a,b)=>(a.name||"").localeCompare(b.name||""));
  if(!rows.length){show("directEmpty");return;}show("directResults");render();
 }catch(error){console.warn("[People] Could not load direct connections:",error?.message||error);show("directError");}
}
$("directSearch").addEventListener("input",render);$("directRetry").addEventListener("click",load);load();
