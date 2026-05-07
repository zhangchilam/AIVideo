import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import * as bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '.env') });

/**
 * 数据库配置
 */
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'aivideo',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

/**
 * 初始化数据库表
 * 如果表不存在，则创建对应的表结构
 * @returns {Promise<void>}
 */
export async function initDatabase() {
  const connection = await pool.getConnection();
  try {
    console.log('🔄 Initializing database tables...');

    // 创建用户表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(255) NOT NULL,
        password_hash VARCHAR(255) NOT NULL DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    try {
      await connection.query(`ALTER TABLE users ADD COLUMN password_hash VARCHAR(255) NOT NULL DEFAULT ''`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }

    try {
      await connection.query(`ALTER TABLE users ADD UNIQUE KEY uniq_users_username (username)`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_KEYNAME') throw error;
    }

    try {
      await connection.query(`ALTER TABLE users ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'user'`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }

    try {
      const adminUsername = String(process.env.ADMIN_USERNAME || 'admin').trim();
      const adminPassword = String(process.env.ADMIN_PASSWORD || 'admin123456');
      const [adminRows] = await connection.query('SELECT id FROM users WHERE role = ? LIMIT 1', ['admin']);
      if ((adminRows as any[]).length === 0 && adminUsername) {
        const passwordHash = await bcrypt.hash(adminPassword, 10);
        await connection.query('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [
          adminUsername,
          passwordHash,
          'admin'
        ]);
      }
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
    }

    // 创建风格管理表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS styles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        preview_url VARCHAR(1024),
        positive_prompt TEXT,
        negative_prompt TEXT,
        sort_order INT DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS prompts (
        purpose VARCHAR(64) PRIMARY KEY,
        prompt TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS script_planning_runs (
        id VARCHAR(36) PRIMARY KEY,
        purpose VARCHAR(64) NOT NULL,
        model VARCHAR(128) NOT NULL,
        input_text LONGTEXT NOT NULL,
        input_length INT NOT NULL,
        output_raw LONGTEXT NOT NULL,
        output_json LONGTEXT NULL,
        response_id VARCHAR(128) NULL,
        status VARCHAR(32) NOT NULL,
        error_json LONGTEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_script_planning_runs_created_at (created_at),
        INDEX idx_script_planning_runs_status (status),
        INDEX idx_script_planning_runs_purpose (purpose)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS image_generation_configs (
        purpose VARCHAR(64) PRIMARY KEY,
        width INT NULL,
        height INT NULL,
        scale DECIMAL(4,3) NOT NULL DEFAULT 0.500,
        force_single TINYINT(1) NOT NULL DEFAULT 1,
        return_url TINYINT(1) NOT NULL DEFAULT 1,
        watermark_add_logo TINYINT(1) NOT NULL DEFAULT 1,
        watermark_position INT NOT NULL DEFAULT 0,
        watermark_language INT NOT NULL DEFAULT 0,
        watermark_opacity DECIMAL(4,3) NOT NULL DEFAULT 1.000,
        watermark_text VARCHAR(255) NOT NULL DEFAULT 'AI生成',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS video_generation_configs (
        purpose VARCHAR(64) PRIMARY KEY,
        seed INT NOT NULL DEFAULT -1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id VARCHAR(36) PRIMARY KEY,
        user_id INT NOT NULL,
        title VARCHAR(255) NOT NULL DEFAULT '',
        status VARCHAR(32) NOT NULL DEFAULT 'creating',
        current_version_id VARCHAR(36) NULL,
        current_version_no INT NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_projects_user_id (user_id),
        INDEX idx_projects_status (status),
        INDEX idx_projects_updated_at (updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS project_versions (
        id VARCHAR(36) PRIMARY KEY,
        project_id VARCHAR(36) NOT NULL,
        version_no INT NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'creating',
        change_type VARCHAR(32) NOT NULL DEFAULT 'initial',
        base_version_id VARCHAR(36) NULL,
        planning_doc_json LONGTEXT NULL,
        selected_state_json LONGTEXT NULL,
        llm_response_id VARCHAR(128) NULL,
        error_json LONGTEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_project_versions_project_id (project_id),
        INDEX idx_project_versions_version_no (project_id, version_no),
        INDEX idx_project_versions_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS project_media (
        id VARCHAR(36) PRIMARY KEY,
        project_id VARCHAR(36) NOT NULL,
        scope VARCHAR(16) NOT NULL,
        item_name VARCHAR(255) NOT NULL,
        prompt TEXT NOT NULL,
        image_url VARCHAR(2048) NOT NULL,
        remote_url VARCHAR(2048) NOT NULL DEFAULT '',
        local_url VARCHAR(2048) NULL,
        generated_at DATETIME NULL,
        remote_expires_at DATETIME NULL,
        sync_status VARCHAR(16) NOT NULL DEFAULT 'pending',
        sync_error VARCHAR(512) NULL,
        source_version_id VARCHAR(36) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_project_media_project_id (project_id),
        INDEX idx_project_media_scope_item (project_id, scope, item_name),
        INDEX idx_project_media_created_at (created_at),
        INDEX idx_project_media_sync_status (sync_status, created_at),
        INDEX idx_project_media_remote_expires_at (remote_expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN remote_url VARCHAR(2048) NOT NULL DEFAULT ''`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN local_url VARCHAR(2048) NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN generated_at DATETIME NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN remote_expires_at DATETIME NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN sync_status VARCHAR(16) NOT NULL DEFAULT 'pending'`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD COLUMN sync_error VARCHAR(512) NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD INDEX idx_project_media_sync_status (sync_status, created_at)`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_KEYNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE project_media ADD INDEX idx_project_media_remote_expires_at (remote_expires_at)`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_KEYNAME') throw error;
    }
    await connection.query(
      `UPDATE project_media
       SET remote_url = CASE
         WHEN TRIM(COALESCE(remote_url, '')) = '' THEN image_url
         ELSE remote_url
       END,
       generated_at = COALESCE(generated_at, created_at),
       remote_expires_at = COALESCE(remote_expires_at, DATE_ADD(COALESCE(generated_at, created_at), INTERVAL 24 HOUR)),
       sync_status = CASE
         WHEN local_url IS NOT NULL AND TRIM(local_url) <> '' THEN 'synced'
         WHEN sync_status IN ('synced', 'failed', 'pending') THEN sync_status
         ELSE 'pending'
       END`
    );

    await connection.query(`
      CREATE TABLE IF NOT EXISTS project_chat_messages (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        project_id VARCHAR(36) NOT NULL,
        user_id INT NOT NULL,
        role VARCHAR(16) NOT NULL,
        text LONGTEXT NOT NULL,
        agent_report_json LONGTEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_project_chat_project_id (project_id),
        INDEX idx_project_chat_user_id (user_id),
        INDEX idx_project_chat_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS storyboard_image_window_messages (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        project_id VARCHAR(36) NOT NULL,
        version_id VARCHAR(36) NOT NULL,
        shot_id INT NOT NULL,
        role VARCHAR(16) NOT NULL,
        message_type VARCHAR(32) NOT NULL,
        mode VARCHAR(32) NOT NULL DEFAULT '',
        content LONGTEXT NULL,
        payload_json LONGTEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_storyboard_image_window_project_version_shot (project_id, version_id, shot_id, id),
        INDEX idx_storyboard_image_window_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS voice_speakers (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        voice_type VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL,
        avatar VARCHAR(2048) NOT NULL DEFAULT '',
        gender VARCHAR(64) NOT NULL DEFAULT '',
        age VARCHAR(64) NOT NULL DEFAULT '',
        languages_json LONGTEXT NOT NULL,
        language_texts_json LONGTEXT NOT NULL,
        categories_json LONGTEXT NOT NULL,
        normal_labels_json LONGTEXT NOT NULL,
        special_labels_json LONGTEXT NOT NULL,
        tags_json LONGTEXT NOT NULL,
        emotions_json LONGTEXT NOT NULL,
        trial_url VARCHAR(2048) NOT NULL DEFAULT '',
        short_trial_url VARCHAR(2048) NOT NULL DEFAULT '',
        description TEXT NULL,
        resource_id VARCHAR(128) NOT NULL DEFAULT '',
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        last_synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_voice_type_resource_id (voice_type, resource_id),
        INDEX idx_voice_speakers_active_updated (is_active, updated_at),
        INDEX idx_voice_speakers_name (name),
        INDEX idx_voice_speakers_resource_id (resource_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    try {
      await connection.query(`ALTER TABLE voice_speakers ADD COLUMN language_texts_json LONGTEXT NOT NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
    try {
      await connection.query(`ALTER TABLE voice_speakers ADD COLUMN emotions_json LONGTEXT NOT NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }

    await connection.query(`
      CREATE TABLE IF NOT EXISTS audio_speaker_configs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        resource_id VARCHAR(128) NOT NULL,
        voice_type VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL DEFAULT '',
        gender VARCHAR(64) NOT NULL DEFAULT '',
        age VARCHAR(64) NOT NULL DEFAULT '',
        language VARCHAR(255) NOT NULL DEFAULT '',
        features VARCHAR(512) NOT NULL DEFAULT '',
        emotions_json LONGTEXT NOT NULL,
        description TEXT NULL,
        trial_url VARCHAR(2048) NOT NULL DEFAULT '',
        avatar VARCHAR(2048) NOT NULL DEFAULT '',
        sort_order INT NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_audio_speaker_resource_voice (resource_id, voice_type),
        INDEX idx_audio_speaker_sort (sort_order, id),
        INDEX idx_audio_speaker_name (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    try {
      await connection.query(`ALTER TABLE audio_speaker_configs ADD COLUMN emotions_json LONGTEXT NOT NULL`);
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_FIELDNAME') throw error;
    }

    const [promptRows] = await connection.query('SELECT purpose FROM prompts WHERE purpose = ? LIMIT 1', ['剧本策划']);
    if ((promptRows as any[]).length === 0) {
      await connection.query(
        'INSERT INTO prompts (purpose, prompt) VALUES (?, ?)',
        [
          '剧本策划',
          [
            '你是专业的短剧剧本策划助手。',
            '你必须只输出严格 JSON，不要输出任何 Markdown、代码块标记或多余字符。',
            '请根据用户输入生成“项目名称”和“策划文档”各字段内容。',
            '“视觉风格.风格名称”只能从以下选项中选取且不要包含多余字符：写实风格、国漫风格、日漫二次元、韩漫二次元、油画风格、电影风格。',
            '“角色列表”的每个元素必须使用固定键名：角色名称、角色配音、角色提示词。',
            '“场景列表”的每个元素必须使用固定键名：场景名称、场景提示词。',
            '“分镜列表”中每个分镜“台词内容”只允许出现一个人的台词，不要输出与台词无关的文字。',
          ].join('\n'),
        ]
      );
    }

    for (const cfg of [
      { purpose: '角色生图', width: 2048, height: 2048 },
      { purpose: '分镜生图', width: null, height: null }
    ]) {
      const [imageConfigRows] = await connection.query(
        'SELECT purpose FROM image_generation_configs WHERE purpose = ? LIMIT 1',
        [cfg.purpose]
      );
      if ((imageConfigRows as any[]).length === 0) {
        await connection.query(
          'INSERT INTO image_generation_configs (purpose, width, height, scale, force_single, return_url, watermark_add_logo, watermark_position, watermark_language, watermark_opacity, watermark_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [cfg.purpose, cfg.width, cfg.height, 0.5, 1, 1, 1, 0, 0, 1, 'AI生成']
        );
      }
    }
    const [videoConfigRows] = await connection.query(
      'SELECT purpose FROM video_generation_configs WHERE purpose = ? LIMIT 1',
      ['分镜视频生成']
    );
    if ((videoConfigRows as any[]).length === 0) {
      await connection.query(
        'INSERT INTO video_generation_configs (purpose, seed) VALUES (?, ?)',
        ['分镜视频生成', -1]
      );
    }

    console.log('✅ Database tables initialized successfully.');
  } catch (error) {
    console.error('❌ Error initializing database:', error);
    throw error;
  } finally {
    connection.release();
  }
}

export default pool;
