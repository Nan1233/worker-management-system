const positiveInt = value => (typeof value === 'number' || typeof value === 'string') && Number.isSafeInteger(Number(value)) && Number(value) > 0;

const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
};

const validate = (schema) => {
  const fields = Object.entries(schema || {});
  return (req, res, next) => {
  const errors = {};
  const isNonProductWork = Number(req.body?.process_id) === 30002 || Number(req.body?.process_id) === 60006 ||
    String(req.body?.process_code || req.body?.extra_data?.process_code || '').trim().toUpperCase() === 'CVK';

  for (const [field, rules] of fields) {
    const source = rules.in === 'params' ? req.params : rules.in === 'query' ? req.query : req.body;
    const value = source?.[field];
    const requiredForField = rules.required && !(isNonProductWork && field === 'product_name');
    if (requiredForField && (value === undefined || value === null || value === '')) errors[field] = `${field} là bắt buộc`;
    else if (value === null && rules.nullable && !requiredForField) continue;
    else if (value !== undefined && rules.type === 'positiveInt' && !positiveInt(value)) errors[field] = `${field} không hợp lệ`;
    else if (value !== undefined && rules.type === 'date' && !validDate(value)) errors[field] = `${field} không hợp lệ`;
    else if (value !== undefined && rules.type === 'string' && typeof value !== 'string') errors[field] = `${field} phải là văn bản`;
    else if (typeof value === 'string' && rules.minLength && value.trim().length < rules.minLength) errors[field] = `${field} phải có ít nhất ${rules.minLength} ký tự`;
    else if (value !== undefined && rules.type === 'number' && !((typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value)))) errors[field] = `${field} không hợp lệ`;
    else if (value !== undefined && rules.type === 'array' && !Array.isArray(value)) errors[field] = `${field} phải là danh sách`;
    else if (Array.isArray(value) && rules.minItems && value.length < rules.minItems) errors[field] = `${field} phải có ít nhất ${rules.minItems} phần tử`;
    else if (Array.isArray(value) && rules.maxItems && value.length > rules.maxItems) errors[field] = `${field} chỉ được tối đa ${rules.maxItems} phần tử`;
    else if (Array.isArray(value) && rules.itemType === 'positiveInt' && value.some(item => !positiveInt(item))) errors[field] = `${field} chứa phần tử không hợp lệ`;
    else if (Array.isArray(value) && rules.unique && new Set(value.map(item => rules.itemType === 'positiveInt' ? Number(item) : String(item))).size !== value.length) errors[field] = `${field} không được chứa phần tử trùng`;
    else if (value !== undefined && rules.maxLength && String(value).length > rules.maxLength) errors[field] = `${field} vượt quá ${rules.maxLength} ký tự`;
  }
  if (Object.keys(errors).length) return res.status(422).json({ success:false, message:'Dữ liệu yêu cầu không hợp lệ', errors });
  next();
  };
};

module.exports = validate;
