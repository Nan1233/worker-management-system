export type ExtraFieldDefinition = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  required?: boolean;
  placeholder?: string;
  unit?: string;
  options?: Array<{ value: string; label: string }>;
};

/**
 * NGUYÊN TẮC:
 * Đây là nguồn cấu hình duy nhất cho "Thông tin riêng công đoạn".
 * % học việc đã nằm ở phần thông tin công nhân nên KHÔNG hiển thị lại ở đây.
 */
export const PROCESS_SPECIFIC_FIELDS: Record<string, ExtraFieldDefinition[]> = {
  "cat-long": [],
  mai: [],
  do: [],

  "kiem-1": [
    { key: "press_date", label: "Ngày tháng Ép", type: "date" },
    { key: "press_box_shift", label: "Ca / thùng Ép", type: "text" },
  ],

  "kiem-2": [],

  can: [
    { key: "stop_reason", label: "Lý do dừng máy", type: "text" },
  ],

  ep: [],

  bavia: [
    { key: "xlbv_classification", label: "Loại công việc XLBV", type: "select", required: true, options: [
      { value: "DIRECT", label: "Trực tiếp (DIRECT)" },
      { value: "INDIRECT", label: "Gián tiếp (INDIRECT)" },
      { value: "OUTSIDE", label: "Bên ngoài (OUTSIDE)" },
    ] },
    { key: "xlbv_eligible_hours", label: "Giờ đủ điều kiện tính KH (DIRECT)", type: "number", unit: "giờ" },
    { key: "xlbv_work_description", label: "Mô tả công việc (INDIRECT / OUTSIDE)", type: "text" },
  ],

  sx3: [
    { key: "stop_reason", label: "Lý do dừng máy", type: "text" },
  ],
};

export const getProcessExtraFields = (slug: string): ExtraFieldDefinition[] =>
  PROCESS_SPECIFIC_FIELDS[slug] || [];

export const processExtraFields: Record<string, ExtraFieldDefinition[]> = PROCESS_SPECIFIC_FIELDS;
