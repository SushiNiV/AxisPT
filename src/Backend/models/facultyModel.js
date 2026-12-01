'use strict';

const db = require('../config/db');
const { withTransaction } = require('../../utils/transaction');

// getAll / getById / getByUserId used to be three copies of this SELECT.
// Column aliases (designation_id, is_active, email) are kept: the frontend relies on them.
const FACULTY_SELECT = `
  SELECT
    f.faculty_id,
    f.user_id,
    f.last_name,
    f.first_name,
    f.middle_name,
    f.suffix,
    f.designation,
    f.designation AS designation_id,
    f.program_id,
    f.account_status,
    f.account_status AS is_active,
    f.is_external,
    d.designation_name,
    u.username,
    u.school_email AS email,
    (SELECT ur.role_id FROM user_roles ur
      WHERE ur.user_id = f.user_id
      ORDER BY ur.role_id LIMIT 1) AS role_id
  FROM faculties f
  LEFT JOIN designations d ON f.designation = d.designation_id
  LEFT JOIN users u ON f.user_id = u.user_id
`;

class FacultyModel {
  /**
   * Staff accounts by default. Pass { external: true } for external instructors
   * (people with no login), so the account lists and counts never include them.
   */
  static async getAll(includeInactive = false, { external = false } = {}) {
    const where = [];
    const params = [];

    // If external is false, only show staff. If null, show ALL. If true, only external.
    if (external === false) {
      where.push('f.is_external = false');
    } else if (external === true) {
      where.push('f.is_external = true');
    }

    if (!includeInactive) {
      where.push('f.account_status = true');
    }

    const { rows } = await db.query(
      `${FACULTY_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.last_name ASC`,
      params
    );
    return rows;
}

  /** Everyone who can be assigned to teach: CPT staff and external instructors. */
  static async getAssignable() {
    const { rows } = await db.query(
      `${FACULTY_SELECT} WHERE f.account_status = true ORDER BY f.is_external, f.last_name ASC`
    );
    return rows;
  }

  static async getById(facultyId) {
    const { rows } = await db.query(`${FACULTY_SELECT} WHERE f.faculty_id = $1`, [facultyId]);
    return rows[0] || null;
  }

  static async getByUserId(userId, client = db) {
    const { rows } = await client.query(`${FACULTY_SELECT} WHERE f.user_id = $1`, [userId]);
    return rows[0] || null;
  }

  static async create(data, client = db) {
    const { user_id, last_name, first_name, middle_name, suffix, designation_id, program_id, account_status, is_external = false } = data;
    const { rows } = await client.query(`
      INSERT INTO faculties
        (user_id, last_name, first_name, middle_name, suffix, designation, program_id, account_status, is_external)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `, [user_id, last_name, first_name, middle_name ?? null, suffix ?? null, designation_id ?? null, program_id ?? null, account_status, is_external]);
    return rows[0];
  }


  /**
   * Partial update: only fields that are actually provided are written.
   * (Previously middle_name, suffix and designation were reset to NULL
   * whenever a request omitted them.)
   */
  static async updateByUserId(userId, data, client = db) {
    const sets = [];
    const values = [];
    const set = (column, value) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (data.user_id !== undefined) set('user_id', data.user_id); 
    if (data.last_name) set('last_name', data.last_name);
    if (data.first_name) set('first_name', data.first_name);
    if (data.middle_name !== undefined) set('middle_name', data.middle_name);
    if (data.suffix !== undefined) set('suffix', data.suffix);
    if (data.designation_id !== undefined) set('designation', data.designation_id);
    if (data.program_id !== undefined) set('program_id', data.program_id);
    if (typeof data.account_status === 'boolean') set('account_status', data.account_status);
    if (typeof data.is_external === 'boolean') set('is_external', data.is_external);

    sets.push('updated_at = NOW()');
    values.push(userId);

    const { rows } = await client.query(
      `UPDATE faculties SET ${sets.join(', ')} WHERE user_id = $${values.length} RETURNING *`,
      values
    );
    return rows[0] || null;
  }

  /** Flips users.is_active and faculties.account_status together. Pass a client to join a transaction. */
  static async setActiveByUserId(userId, isActive, client = db) {
    await client.query(
      'UPDATE users SET is_active = $1, updated_at = NOW() WHERE user_id = $2',
      [isActive, userId]
    );
    const { rows } = await client.query(
      'UPDATE faculties SET account_status = $1, updated_at = NOW() WHERE user_id = $2 RETURNING *',
      [isActive, userId]
    );
    return rows[0] || null;
  }

  /** Archive / restore an external instructor. Staff accounts are never touched here. */
  static async setExternalActive(facultyId, active, client = db) {
    const { rows } = await client.query(
      `UPDATE faculties SET account_status = $1, updated_at = NOW()
        WHERE faculty_id = $2 AND is_external = true
        RETURNING *`,
      [active, facultyId]
    );
    return rows[0] || null;
  }

  // Soft delete / restore. Both tables now change in ONE transaction.
  static deleteByUserId(userId) {
    return withTransaction((client) => FacultyModel.setActiveByUserId(userId, false, client));
  }

  static restoreByUserId(userId) {
    return withTransaction((client) => FacultyModel.setActiveByUserId(userId, true, client));
  }
}

module.exports = FacultyModel;