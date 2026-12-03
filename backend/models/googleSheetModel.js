const db = require("../config/db");
const { callbackQuery } = require("../utils/callbackQuery");


const GoogleSheet = {



    // tìm sheet theo ngày

    findByDate(date){

        return callbackQuery(db, `
                SELECT *

                FROM google_sheets

                WHERE report_date=?

                `,

                [date]).then(rows => rows[0]);

    },





    // lưu sheet mới


    create(data){


        return callbackQuery(db, `
                INSERT INTO google_sheets

                (
                    report_date,
                    spreadsheet_id,
                    spreadsheet_url
                )

                VALUES (?,?,?)

                `,


                [

                    data.report_date,

                    data.spreadsheet_id,

                    data.spreadsheet_url

                ]);


    }



};



module.exports = GoogleSheet;