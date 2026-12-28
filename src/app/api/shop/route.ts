[
  {
    "search": "category IN ('novel', 'webtoon', 'shortform')",
    "replace": "category IN ('novel', 'webtoon')"
  },
  {
    "search": "const rawAudioInput = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';",
    "replace": "const rawAudioInput = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';\n      const rawCoverImage = typeof body.coverImage === 'string' ? body.coverImage.trim() : '';\n      const customCoverImage =\n        (rawCoverImage.startsWith('data:image/') || rawCoverImage.startsWith('https://')) &&\n        rawCoverImage.length <= 350_000\n          ? rawCoverImage\n          : '';"
  },
  {
    "search": "          : existing.audio_base64;",
    "replace": "          : existing.audio_base64;\n        if (customCoverImage) {\n          try {\n            await ensureCoverTables(db);\n            await db\n              .prepare(\n                `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,\n              )\n              .bind(targetItemId, customCoverImage, normalizeBaseProjectTitle(title), chapterNo)\n              .run();\n          } catch {\n            // ignore cover save error\n          }\n        }"
  },
  {
    "search": "        const baseTitle = normalizeBaseProjectTitle(title);",
    "replace": "        const baseTitle = normalizeBaseProjectTitle(title);\n        if (customCoverImage) {\n          await db\n            .prepare(\n              `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,\n            )\n            .bind(itemId, customCoverImage, baseTitle, chapterNo)\n            .run();\n          autoCoverAssigned = true;\n        }"
  },
  {
    "search": "        const pool = (candRes.results || []).map((r) => r.image_data).filter(Boolean);",
    "replace": "        const pool =\n          autoCoverAssigned || category === 'shortform'\n            ? []\n            : (candRes.results || []).map((r) => r.image_data).filter(Boolean);"
  }
]