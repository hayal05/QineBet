'use strict';

const { hashPassword, verifyPassword } = require('./password');
const { findUserForLogin } = require('../db/users');

// A real hash of a throwaway password, made once on first use. When the email
// is unknown we still verify against it, so "no such email" costs about as much
// time as "wrong password" and the response time does not reveal which emails
// have accounts.
let dummyHash = null;

// Returns the user id when the email and password match, otherwise null.
// The caller shows one generic message for every failure.
async function checkLogin(pool, email, password) {
  const user = await findUserForLogin(pool, email);
  if (!user) {
    dummyHash ??= hashPassword('this is not anyone\'s password');
    await verifyPassword(password, await dummyHash);
    return null;
  }
  return (await verifyPassword(password, user.password_hash)) ? user.id : null;
}

module.exports = { checkLogin };
