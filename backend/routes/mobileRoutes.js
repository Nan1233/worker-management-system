const express = require("express");
const { deliverIosProfile, getIosInstallPage } = require("../controllers/mobileProfileController");

const router = express.Router();

router.get("/ios-profile", deliverIosProfile);
router.get("/ios", getIosInstallPage);

module.exports = router;
