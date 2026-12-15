'use strict';
// Isolated workbook arithmetic oracle. Explicit Excel cells only; NOT wired to
// database reports until owner confirms I/K/L and classification mappings.
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
function calculateRow({I,L,rate,P}={}){
 const raw=valid(I)&&valid(L)&&valid(rate)?I*L*rate:null;
 const O=valid(raw)?raw:null;
 return {O,Q:O>0&&valid(P)?P/O:null};
}
function calculateMonthly(rows){
 const unavailable={E4:null,F4:null,G4:null,H4:null};
 if(!Array.isArray(rows)||rows.some(r=>!['tt','BÊN NGOÀI'].includes(r?.sheet)))return unavailable;
 const tt=rows.filter(r=>r.sheet==='tt');if(!tt.length)return unavailable;
 let E4=0,F4=0;
 for(const row of tt){const {O}=calculateRow(row);if(!valid(O)||!valid(row.P))return unavailable;E4+=O;F4+=row.P;}
 if(!valid(E4)||!valid(F4))return unavailable;
 const G4=E4>0?F4/E4:null;
 const H4=G4===null?null:G4>=1.01?30:G4>.95?25:G4>.9?20:G4>.85?15:G4>=.8?10:0;
 return {E4,F4,G4,H4};
}
module.exports={calculateRow,calculateMonthly};
