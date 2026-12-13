'use strict';
// The documented synthetic checks cannot open TCP or local desktop sockets.
require('node:net').Socket.prototype.connect = function () {
  throw new Error('OFFLINE_CHECK_NO_NETWORK_OR_DESKTOP_PIPE');
};
