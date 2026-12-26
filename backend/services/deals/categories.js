'use strict';

/** The task categories a search can name: those with a list of what a job includes (config/gigRequirements.js), and "Other". */
const { REQUIREMENTS } = require('../../config/gigRequirements');

module.exports = { GIG_CATEGORIES: [...Object.keys(REQUIREMENTS), 'Other'] };
