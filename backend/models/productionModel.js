const db = require("../config/db");
const { callbackQuery } = require("../utils/callbackQuery");



// Legacy writes do not carry the validated XLBV mapping or approval snapshot.
// Reject them rather than bypassing the canonical temp -> approval workflow.
async function assertNotXlbvLegacyWrite(processId, reportId = null) {
    const [rows] = await db.promise().query(
        reportId == null
            ? "SELECT p.process_code FROM processes p WHERE p.id=? LIMIT 1"
            : "SELECT p.process_code, r.extra_data FROM production_reports r LEFT JOIN processes p ON p.id=r.process_id WHERE r.id=? LIMIT 1",
        [reportId == null ? processId : reportId]
    );
    const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
    const hasSavedXlbvMapping = reportId != null && rows.length > 0
        && Object.prototype.hasOwnProperty.call(parseExtraData(rows[0].extra_data, true), 'xlbv_mapping_v1');
    if (!rows.length || !rows[0].process_code
        || String(rows[0].process_code || '').trim().toUpperCase() === 'XLBV'
        || hasSavedXlbvMapping) {
        const error = new Error('Legacy approved write cannot modify XLBV or an unknown report');
        error.status = 422;
        error.code = 'XLBV_LEGACY_WRITE_BLOCKED';
        error.isPublic = true;
        throw error;
    }
    if (reportId != null && processId != null) {
        const [target] = await db.promise().query('SELECT process_code FROM processes WHERE id=? LIMIT 1', [processId]);
        if (!target.length || String(target[0].process_code || '').trim().toUpperCase() === 'XLBV') {
            const error = new Error('Legacy approved write cannot change a report into XLBV');
            error.status = 422; error.code = 'XLBV_LEGACY_WRITE_BLOCKED'; error.isPublic = true;
            throw error;
        }
    }
}

const Production = {


// =================================
// TẠO BÁO CÁO ĐÃ DUYỆT
// =================================

async create(data){
    await assertNotXlbvLegacyWrite(data.process_id);

    const sql = `

        INSERT INTO production_reports
        (
            worker_id,
            process_id,

            work_date,
            shift,
            machine_no,

            total_time,
            actual_time,
            deduction_time,

            product_name,

            standard_output,
            actual_output,

            tt_ok,
            tt_ng,

            kqd_dap_lai,
            kqd_tuot,

            vo_do_long,
            xuoc_do_long,

            cong_gay,
            xoay,

            khong_dut,
            bavia_hut,

            ppcm,
            loi_cao_su,

            ng_kich_thuoc,
            cat_lem,

            note
        )

        VALUES
        (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)

        `;

        return callbackQuery(db, sql,

            [

                data.worker_id,
                data.process_id,

                data.work_date,
                data.shift,
                data.machine_no,

                data.total_time,
                data.actual_time,
                data.deduction_time,

                data.product_name,

                data.standard_output,
                data.actual_output,

                data.tt_ok,
                data.tt_ng,

                data.kqd_dap_lai,
                data.kqd_tuot,

                data.vo_do_long,
                data.xuoc_do_long,

                data.cong_gay,
                data.xoay,

                data.khong_dut,
                data.bavia_hut,

                data.ppcm,
                data.loi_cao_su,

                data.ng_kich_thuoc,
                data.cat_lem,

                data.note

            ]);


},




// =================================
// LẤY TẤT CẢ
// =================================

getAll(){


    const sql = `

        SELECT

            pr.*,

            p.process_name,

            w.worker_code,

            u.full_name


        FROM production_reports pr


        INNER JOIN workers w

        ON pr.worker_id=w.id


        INNER JOIN users u

        ON w.user_id=u.id


        LEFT JOIN processes p

        ON pr.process_id=p.id


        ORDER BY

            pr.work_date DESC,

            pr.created_at DESC


        `;

        return callbackQuery(db, sql);


},





// =================================
// LẤY DANH SÁCH NGÀY
// =================================

getDates(){


    const sql = `


        SELECT DISTINCT

            DATE(work_date) AS date


        FROM production_reports


        ORDER BY date DESC


        `;

        return callbackQuery(db, sql);


},





// =================================
// LẤY THEO NGÀY
// =================================

getByDate(date){


    const sql = `


        SELECT

            pr.*,

            p.process_name,

            w.worker_code,

            u.full_name


        FROM production_reports pr


        INNER JOIN workers w

        ON pr.worker_id=w.id


        INNER JOIN users u

        ON w.user_id=u.id


        LEFT JOIN processes p

        ON pr.process_id=p.id


        WHERE pr.work_date = ?


        ORDER BY pr.created_at ASC


        `;

        return callbackQuery(db, sql,

            [date]);


},





// =================================
// CHI TIẾT
// =================================

getById(id){


    const sql = `


        SELECT

            pr.*,

            p.process_name,

            w.worker_code,

            u.full_name


        FROM production_reports pr


        INNER JOIN workers w

        ON pr.worker_id=w.id


        INNER JOIN users u

        ON w.user_id=u.id


        LEFT JOIN processes p

        ON pr.process_id=p.id


        WHERE pr.id=?


        `;

        return callbackQuery(db, sql,

            [id]).then(rows => rows[0]);


},





// =================================
// UPDATE
// =================================

async update(id,data){
    await assertNotXlbvLegacyWrite(data.process_id, id);


    const sql = `


        UPDATE production_reports

        SET

            process_id=?,

            work_date=?,

            shift=?,

            machine_no=?,


            total_time=?,

            actual_time=?,

            deduction_time=?,


            product_name=?,


            standard_output=?,

            actual_output=?,


            tt_ok=?,

            tt_ng=?,


            kqd_dap_lai=?,

            kqd_tuot=?,


            vo_do_long=?,

            xuoc_do_long=?,


            cong_gay=?,

            xoay=?,


            khong_dut=?,

            bavia_hut=?,


            ppcm=?,

            loi_cao_su=?,


            ng_kich_thuoc=?,

            cat_lem=?,


            note=?


        WHERE id=?


        `;

        return callbackQuery(db, sql,

            [

                data.process_id,

                data.work_date,

                data.shift,

                data.machine_no,


                data.total_time,

                data.actual_time,

                data.deduction_time,


                data.product_name,


                data.standard_output,

                data.actual_output,


                data.tt_ok,

                data.tt_ng,


                data.kqd_dap_lai,

                data.kqd_tuot,


                data.vo_do_long,

                data.xuoc_do_long,


                data.cong_gay,

                data.xoay,


                data.khong_dut,

                data.bavia_hut,


                data.ppcm,

                data.loi_cao_su,


                data.ng_kich_thuoc,

                data.cat_lem,


                data.note,


                id

            ]);


},





// =================================
// DELETE
// =================================

async delete(id){
    await assertNotXlbvLegacyWrite(null, id);


    return callbackQuery(db, `
            DELETE FROM production_reports
            WHERE id=?
            `,

            [id]);


}



};



module.exports = Production;