'use strict';

/**
 * Dependency-free validation helpers.
 *
 * Design goals:
 *  - Each check is an Express middleware, so routes read declaratively:
 *      router.post('/x', body.requiredString('name'), body.email('email'), handleValidation, ctrl)
 *  - Checks only *collect* errors; `handleValidation` is the single place that
 *    produces the contract's `{ success: false, message, errors }` response.
 *  - `sanitizeRequest` removes operator-shaped keys (`$where`, `a.b`) from
 *    user input. Harmless for SQL, but kept for compatibility and defence.
 */

const validator = require('validator');

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

/** Strip `$` and `.` from an object key (legacy operator-shaped input). */
function cleanKey(key) {
  return String(key).replace(/[.$]/g, '');
}

/**
 * IDs are application-generated nanoid strings (not MongoDB ObjectIds), so any
 * non-empty string is a valid identifier.
 */
function isObjectId(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  if (value && typeof value === 'object' && (value._id || value.id)) {
    return isObjectId(String(value._id || value.id));
  }
  return false;
}

/**
 * Return a deep copy of `value` with operator characters removed from keys and
 * leading `$` removed from string values. Dots inside ordinary strings
 * (emails, names, URLs) are preserved on purpose.
 */
function sanitize(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return value.startsWith('$') ? value.replace(/^\$+/, '') : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item, seen));
  }
  if (value instanceof Date) return value;
  if (isPlainObject(value)) {
    if (seen.has(value)) return {};
    seen.add(value);
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      const safeKey = cleanKey(key);
      if (!safeKey) continue;
      output[safeKey] = sanitize(item, seen);
    }
    return output;
  }
  return value;
}

/** In-place variant used by the Express middleware (req.query may be read-only). */
function sanitizeInPlace(target, seen = new WeakSet()) {
  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i += 1) {
      const cleaned = sanitizeInPlace(target[i], seen);
      if (cleaned !== undefined) target[i] = cleaned;
    }
    return target;
  }
  if (isPlainObject(target)) {
    if (seen.has(target)) return target;
    seen.add(target);
    for (const key of Object.keys(target)) {
      const safeKey = cleanKey(key);
      const cleaned = sanitizeInPlace(target[key], seen);
      if (safeKey !== key || cleaned !== target[key]) {
        try {
          delete target[key];
        } catch (_) {
          /* frozen object — ignore */
        }
      }
      if (safeKey) target[safeKey] = cleaned;
    }
    return target;
  }
  if (typeof target === 'string' && target.startsWith('$')) {
    return target.replace(/^\$+/, '');
  }
  return target;
}

function sanitizeRequest(req, _res, next) {
  for (const bag of [req.body, req.params, req.query]) {
    if (bag && typeof bag === 'object') sanitizeInPlace(bag);
  }
  next();
}

function getPath(object, path) {
  if (!object || !path) return undefined;
  return String(path)
    .split('.')
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), object);
}

function getValue(req, field, source = 'body') {
  if (source === 'any') {
    for (const bag of [req.body, req.query, req.params]) {
      const value = getPath(bag, field);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  return getPath(req[source], field);
}

function normalizeLabel(field) {
  return String(field).split('.').pop().replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

/**
 * Build a chainable validation middleware.
 * @param {string} field  dot path inside the request bag
 * @param {Function} predicate  value => boolean
 * @param {string} message  default failure message
 * @param {object} options  { optional, source, label }
 */
function createCheck(field, predicate, message, options = {}) {
  const state = {
    field,
    predicate,
    message: message || `${options.label || normalizeLabel(field)} is invalid`,
    optional: Boolean(options.optional),
    source: options.source || 'body',
    label: options.label || normalizeLabel(field),
    rules: [],
  };

  const middleware = function validationCheck(req, _res, next) {
    const value = getValue(req, state.field, state.source);
    const missing = value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

    let error = null;
    if (missing) {
      if (!state.optional) error = { field: state.field, message: `${state.label} is required` };
    } else if (!state.predicate(value)) {
      error = { field: state.field, message: state.message };
    } else {
      for (const rule of state.rules) {
        if (!rule.test(value, req)) {
          error = { field: state.field, message: rule.message || state.message };
          break;
        }
      }
    }

    if (error) {
      req.validationErrors = Array.isArray(req.validationErrors) ? req.validationErrors : [];
      req.validationErrors.push(error);
    }
    next();
  };

  middleware.optional = () => {
    state.optional = true;
    return middleware;
  };
  middleware.in = (source) => {
    state.source = source;
    return middleware;
  };
  middleware.min = (length, msg) => {
    state.rules.push({ test: (v) => v.length >= length, message: msg || `${state.label} is too short` });
    return middleware;
  };
  middleware.max = (length, msg) => {
    state.rules.push({ test: (v) => v.length <= length, message: msg || `${state.label} is too long` });
    return middleware;
  };
  middleware.isIn = (values, msg) => {
    state.rules.push({ test: (v) => values.includes(v), message: msg || `${state.label} is invalid` });
    return middleware;
  };
  middleware.matches = (regex, msg) => {
    state.rules.push({ test: (v) => regex.test(String(v)), message: msg || `${state.label} has an invalid format` });
    return middleware;
  };
  middleware.custom = (test, msg) => {
    state.rules.push({ test, message: msg || `${state.label} is invalid` });
    return middleware;
  };
  middleware.withMessage = (msg) => {
    if (state.rules.length) state.rules[state.rules.length - 1].message = msg;
    else state.message = msg;
    return middleware;
  };

  return middleware;
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isString = (v) => typeof v === 'string';

const body = {
  requiredString: (field, label) =>
    createCheck(field, isNonEmptyString, `${label || normalizeLabel(field)} must be a non-empty string`, { label }),
  optionalString: (field, label) =>
    createCheck(field, isString, `${label || normalizeLabel(field)} must be a string`, { optional: true, label }),
  email: (field, label) =>
    createCheck(field, (v) => isString(v) && validator.isEmail(v), 'Please enter a valid email address', {
      optional: true,
      label,
    }),
  requiredEmail: (field, label) =>
    createCheck(field, (v) => isString(v) && validator.isEmail(v), 'Please enter a valid email address', { label }),
  isObjectId: (field, label) =>
    createCheck(field, isObjectId, `${label || normalizeLabel(field)} is not a valid id`, {
      optional: true,
      label,
    }),
  requiredObjectId: (field, label) =>
    createCheck(field, isObjectId, `${label || normalizeLabel(field)} is not a valid id`, {
      label,
    }),
  number: (field, label) =>
    createCheck(field, (v) => typeof v === 'number' && Number.isFinite(v), `${label || normalizeLabel(field)} must be a number`, {
      optional: true,
      label,
    }),
  boolean: (field, label) =>
    createCheck(field, (v) => typeof v === 'boolean', `${label || normalizeLabel(field)} must be a boolean`, {
      optional: true,
      label,
    }),
  array: (field, label) =>
    createCheck(field, Array.isArray, `${label || normalizeLabel(field)} must be an array`, { optional: true, label }),
  enumValue: (field, values, label) =>
    createCheck(field, (v) => values.includes(v), `${label || normalizeLabel(field)} must be one of: ${values.join(', ')}`, {
      optional: true,
      label,
    }),
  dateString: (field, label) =>
    createCheck(
      field,
      (v) => isString(v) && validator.isISO8601(String(v).slice(0, 10)),
      `${label || normalizeLabel(field)} must be a valid date`,
      { optional: true, label }
    ),
};

// Also available on the `body` namespace for one-off checks.
body.createCheck = createCheck;

/** Collected errors → single consistent failure envelope. */
function handleValidation(req, res, next) {
  if (!req.validationErrors || req.validationErrors.length === 0) return next();
  return res.status(400).json({
    success: false,
    message: 'Validation failed',
    errors: req.validationErrors,
  });
}

module.exports = {
  body,
  createCheck,
  sanitize,
  sanitizeRequest,
  sanitizeMiddleware: sanitizeRequest,
  handleValidation,
  getPath,
  isObjectId,
};
