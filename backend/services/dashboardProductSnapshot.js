'use strict';
const {createHash}=require('node:crypto');
const PAGE_SIZE=200;
// Bound the aggregate read and hashing cost. Never silently truncate a snapshot.
const MAX_PRODUCTS=10000;
function buildProductPage(rows,{page,scopeKey,expectedToken}){
  if(rows.length>MAX_PRODUCTS)return {status:413,code:'PRODUCT_SNAPSHOT_TOO_LARGE',message:'Quá nhiều mã sản phẩm. Vui lòng thu hẹp khoảng ngày và tải lại.'};
  // Hash the entire ordered, normalized response, not just the requested page.
  // The database returns rows from one statement snapshot. No local state is needed.
  const token=createHash('sha256').update(JSON.stringify([scopeKey,rows])).digest('hex');
  if(expectedToken!=null&&expectedToken!==token)return {status:409,code:'PRODUCT_SNAPSHOT_CHANGED',message:'Dữ liệu sản phẩm đã thay đổi. Vui lòng tải lại.'};
  const offset=(page-1)*PAGE_SIZE;
  if(page>1&&offset>=rows.length)return {status:409,code:'PRODUCT_SNAPSHOT_CHANGED',message:'Trang sản phẩm không còn hợp lệ. Vui lòng tải lại.'};
  return {product_page:{page,page_size:PAGE_SIZE,has_more:offset+PAGE_SIZE<rows.length,total_count:rows.length,snapshot_token:token},product_summary:rows.slice(offset,offset+PAGE_SIZE)};
}
module.exports={PAGE_SIZE,MAX_PRODUCTS,buildProductPage};
