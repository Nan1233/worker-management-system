const createModel = require("./productionTempCreateModel");
const readModel = require("./productionTempReadModel");
const reviewModel = require("./productionTempReviewModel");
const historyModel = require("./productionTempHistoryModel");
const updateModel = require("./productionTempUpdateModel");
const deleteModel = require("./productionTempDeleteModel");

// Model-only facade. Submission orchestration is exposed by productionTempSubmissionService.
module.exports = {
    ...createModel,
    ...readModel,
    ...reviewModel,
    ...historyModel,
    ...updateModel,
    ...deleteModel,
};
