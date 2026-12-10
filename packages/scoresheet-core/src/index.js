const errors = require('./errors');
const model = require('./model');
const { decodeSheet, comparisonKey } = require('./decode');
const pgn = require('./pgn');
const confirm = require('./confirm');

module.exports = {
  ...errors,
  ...model,
  decodeSheet,
  comparisonKey,
  ...pgn,
  ...confirm
};
