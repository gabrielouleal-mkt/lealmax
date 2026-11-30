'use strict';

const express = require('express');

module.exports = function blingRoutes(ctx) {
  const publicRouter = express.Router();
  const protectedRouter = express.Router();

  return {
    public: publicRouter,
    protected: protectedRouter
  };
};
