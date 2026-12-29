/**
 * The eight text functions of the `string` command, from lodash by method:
 * a method import lets the standalone (IIFE) bundle carry only what these
 * functions use instead of all of lodash. The results are pinned by
 * `tests/text-case.spec.ts`.
 */
import capitalize from 'lodash/capitalize.js';
import camelCase from 'lodash/camelCase.js';
import kebabCase from 'lodash/kebabCase.js';
import snakeCase from 'lodash/snakeCase.js';
import startCase from 'lodash/startCase.js';
import escape from 'lodash/escape.js';
import unescape from 'lodash/unescape.js';
import pad from 'lodash/pad.js';
import words from 'lodash/words.js';

export { capitalize, camelCase, kebabCase, snakeCase, startCase, escape, unescape, pad, words };
