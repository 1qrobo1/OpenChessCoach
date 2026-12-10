'use strict';

const contract = require('./contract');
const game = require('./game');
const timeControl = require('./time-control');

module.exports = {
  ...contract,
  ...game,
  ...timeControl
};
