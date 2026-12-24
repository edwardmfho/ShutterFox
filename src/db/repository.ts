import type { DatabaseSync, SQLInputValue } from "node:sqlite"
import { captionPreferences, defaultCaptionPreferences, type CaptionPreferences, captionSource, type CaptionSource } from "../shared/contracts"
import type { Details, Face, FacePreview, GroupFace, Input, PetSpecies, Photo, Person, Query, Result, Summary } from "../shared/contracts"
import { textModel } from "../shared/textModel"

const migrations = [`
 CREATE TABLE photos(
  id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, folder TEXT NOT NULL, name TEXT NOT NULL,
  hash TEXT UNIQUE NOT NULL, taken INTEGER NOT NULL, imported INTEGER NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, bytes INTEGER NOT NULL, camera TEXT NOT NULL,
  tags TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', favourite INTEGER NOT NULL DEFAULT 0, scanned INTEGER DEFAULT 0
 );
 CREATE INDEX timeline ON photos(taken,id);
 CREATE INDEX alphabetical ON photos(name COLLATE NOCASE,id);
 CREATE INDEX imports ON photos(imported,id);
 CREATE INDEX favorites ON photos(favourite,taken,id);
 CREATE INDEX folders ON photos(folder,taken,id);
 CREATE INDEX missing ON photos(taken,id) WHERE caption='';
 CREATE INDEX unscanned ON photos(id) WHERE scanned=0;
 CREATE TABLE albums(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE NOT NULL);
 CREATE TABLE membership(album INTEGER REFERENCES albums ON DELETE CASCADE,photo INTEGER REFERENCES photos ON DELETE CASCADE, PRIMARY KEY(album,photo));
 CREATE INDEX by_photo ON membership(photo);
 CREATE TABLE people(id INTEGER PRIMARY KEY,name TEXT NOT NULL DEFAULT '');
 CREATE TABLE faces(id INTEGER PRIMARY KEY,photo INTEGER NOT NULL REFERENCES photos ON DELETE CASCADE,
  person INTEGER REFERENCES people,suggestion INTEGER REFERENCES people,score REAL,embedding BLOB,crop TEXT);
 CREATE INDEX matches ON faces(person,photo);
 CREATE INDEX labels ON faces(photo);
 CREATE INDEX suggestions ON faces(suggestion);
 CREATE TABLE history(id INTEGER PRIMARY KEY,created INTEGER,format TEXT,name TEXT,status TEXT,destination TEXT,photo INTEGER,strip INTEGER);
`, `
 CREATE INDEX counts ON photos(favourite,(caption=''));
 CREATE VIRTUAL TABLE photo_text USING fts5(name,caption,camera,tokenize='trigram');
 INSERT INTO photo_text(rowid,name,caption,camera) SELECT id,name,caption,camera FROM photos;
 CREATE TRIGGER index_photo AFTER INSERT ON photos BEGIN
  INSERT INTO photo_text(rowid,name,caption,camera) VALUES(new.id,new.name,new.caption,new.camera);
 END;
 CREATE TRIGGER change_text AFTER UPDATE OF name,caption,camera ON photos BEGIN
  UPDATE photo_text SET name=new.name,caption=new.caption,camera=new.camera WHERE rowid=new.id;
 END;
 CREATE TRIGGER remove_text AFTER DELETE ON photos BEGIN
  DELETE FROM photo_text WHERE rowid=old.id;
 END;
`, `
 ALTER TABLE faces ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1));
 CREATE INDEX hidden_faces ON faces(id) WHERE hidden=1;
`, `
 CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`, `
 DROP TRIGGER index_photo;
 DROP TRIGGER change_text;
 DROP TRIGGER remove_text;
 DROP TABLE photo_text;
 CREATE VIEW photo_search_content AS
 SELECT id,name,caption,camera,concat_ws(char(10),
  'Folder ' || folder,
  'Taken ' || datetime(taken / 1000.0, 'unixepoch'),
  'Imported ' || datetime(imported / 1000.0, 'unixepoch'),
  'Dimensions ' || width || ' × ' || height,
  'Bytes ' || bytes,
  (SELECT group_concat(trim(
    CASE WHEN typeof(key)='text' THEN key || ' ' ELSE '' END ||
    CASE type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ELSE coalesce(CAST(atom AS TEXT), '') END
   ), char(10))
   FROM json_tree(CASE WHEN json_valid(tags) THEN tags ELSE '{}' END)
   WHERE typeof(key)='text' OR atom IS NOT NULL)
 ) AS metadata FROM photos;
 CREATE VIRTUAL TABLE photo_text USING fts5(name,caption,camera,metadata,tokenize='trigram');
 INSERT INTO photo_text(rowid,name,caption,camera,metadata)
  SELECT id,name,caption,camera,metadata FROM photo_search_content;
 CREATE TRIGGER index_photo AFTER INSERT ON photos BEGIN
  INSERT INTO photo_text(rowid,name,caption,camera,metadata)
   SELECT id,name,caption,camera,metadata FROM photo_search_content WHERE id=new.id;
 END;
 CREATE TRIGGER change_text AFTER UPDATE OF name,caption,camera,folder,taken,imported,width,height,bytes,tags ON photos BEGIN
  UPDATE photo_text SET (name,caption,camera,metadata)=(
   SELECT name,caption,camera,metadata FROM photo_search_content WHERE id=new.id
  ) WHERE rowid=new.id;
 END;
 CREATE TRIGGER remove_text AFTER DELETE ON photos BEGIN
  DELETE FROM photo_text WHERE rowid=old.id;
 END;
`, `
 ALTER TABLE people ADD COLUMN species TEXT CHECK(species IN ('cat','dog'));
 ALTER TABLE photos ADD COLUMN pets_scanned INTEGER NOT NULL DEFAULT 0 CHECK(pets_scanned IN (0,1));
 CREATE INDEX unscanned_pets ON photos(id) WHERE pets_scanned=0;
`, `
 ALTER TABLE photos ADD COLUMN kind TEXT NOT NULL DEFAULT 'photo' CHECK(kind IN ('photo','gif','video'));
 ALTER TABLE photos ADD COLUMN duration REAL;
 ALTER TABLE photos ADD COLUMN source_mtime REAL;
`, `
 CREATE TABLE caption_vectors(
  serial INTEGER PRIMARY KEY AUTOINCREMENT,
  photo INTEGER NOT NULL UNIQUE REFERENCES photos ON DELETE CASCADE,
  embedding BLOB CHECK(length(embedding)=${textModel.dimensions * Float32Array.BYTES_PER_ELEMENT})
 );
 CREATE INDEX pending_caption_vectors ON caption_vectors(serial) WHERE embedding IS NULL;
 INSERT INTO caption_vectors(photo) SELECT id FROM photos WHERE trim(caption)<>'';
 CREATE TRIGGER queue_caption_vector AFTER INSERT ON photos WHEN trim(new.caption)<>'' BEGIN
  INSERT INTO caption_vectors(photo) VALUES(new.id);
 END;
 CREATE TRIGGER refresh_caption_vector AFTER UPDATE OF caption ON photos WHEN new.caption<>old.caption BEGIN
  DELETE FROM caption_vectors WHERE photo=new.id;
  INSERT INTO caption_vectors(photo) SELECT new.id WHERE trim(new.caption)<>'';
 END;
`, `
 ALTER TABLE photos ADD COLUMN gif_picker INTEGER NOT NULL DEFAULT 0 CHECK(gif_picker IN (0,1));
 CREATE INDEX gif_picker_photos ON photos(taken,id) WHERE kind='photo' AND gif_picker=1;
`]
const petDetections = `FROM faces f JOIN people g ON g.id=coalesce(f.person,f.suggestion)
 WHERE f.photo=p.id AND f.hidden=0 AND g.species IS NOT NULL`
const columns = `id,name,hash,taken,imported,favourite,gif_picker AS gifPicker,substr(caption,1,128) AS caption,bytes,kind,duration,
 (SELECT count(*) FROM faces f JOIN people g ON g.id=f.person WHERE f.photo=p.id AND f.hidden=0 AND g.species IS NULL) AS faces,
 (SELECT count(*) ${petDetections}) AS petCount`
const minimumCaptionSimilarity = 0.42

function photoFilters(q: Query) {
  const where = ["1"], args: SQLInputValue[] = []
  if (q.favourites || q.filter === "fav") where.push("favourite=1")
  if (q.empty || q.filter === "empty") where.push("caption=''")
  if (q.filter === "captioned") where.push("caption<>''")
  if (q.filter === "videos") where.push("kind='video'")
  if (q.filter === "gifs") where.push("kind='gif'")
  if (q.filter === "photos") where.push("kind='photo'")
  if (q.filter === "pickerPhotos") where.push("kind='photo' AND gif_picker=1")
  if (q.filter === "faces") where.push("EXISTS(SELECT 1 FROM faces f JOIN people g ON g.id=f.person WHERE f.photo=p.id AND f.hidden=0 AND g.species IS NULL)")
  if (q.filter === "pets") where.push(`EXISTS(SELECT 1 ${petDetections})`)
  if (q.album) { where.push("id IN (SELECT photo FROM membership WHERE album=?)"); args.push(q.album) }
  if (q.excludeAlbum) { where.push("NOT EXISTS(SELECT 1 FROM membership WHERE album=? AND photo=p.id)"); args.push(q.excludeAlbum) }
  if (q.person || q.pet) {
    where.push(`id IN (SELECT f.photo FROM faces f JOIN people g ON g.id=f.person WHERE f.person=? AND f.hidden=0 AND g.species IS ${q.pet ? "NOT " : ""}NULL)`)
    args.push(q.pet ?? q.person!)
  }
  if (q.folder) { where.push("folder=?"); args.push(q.folder) }
  return { where, args }
}

export class Repository {
  db: DatabaseSync
  constructor(path: string) {
    const Driver = __OFFLINE__ ? require("node:sqlite").DatabaseSync : require("better-sqlite3")
    this.db = new Driver(path)
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON")
    const current = this.one<{ user_version: number }>("PRAGMA user_version").user_version
    if (current > migrations.length) throw Error("This library requires a newer ShutterFox version")
    migrations.slice(current).forEach((sql, i) => this.transaction(() => this.db.exec(sql + "; PRAGMA user_version=" + (current + i + 1))))
  }
  transaction<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE")
    try { const result = fn(); this.db.exec("COMMIT"); return result }
    catch (error) { this.db.exec("ROLLBACK"); throw error }
  }
  all<T>(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).all(...args) as T[] }
  one<T>(sql: string, ...args: SQLInputValue[]) {
    const row = this.db.prepare(sql).get(...args)
    if (!row) throw Error("Item no longer exists")
    return row as T
  }
  run(sql: string, ...args: SQLInputValue[]) { return Number(this.db.prepare(sql).run(...args).lastInsertRowid) }
  private setting(key: string) {
    return (this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined)?.value ?? null
  }
  private saveSetting(key: string, value: string) {
    this.run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value)
  }
  captionSource(): CaptionSource { return captionSource.catch("ollama").parse(this.setting("captionSource")) }
  setCaptionSource(source: CaptionSource) { this.saveSetting("captionSource", source) }
  captionModel() { return this.setting("captionModel") }
  setCaptionModel(model: string | null) {
    if (model === null) this.run("DELETE FROM settings WHERE key='captionModel'")
    else this.saveSetting("captionModel", model)
  }
  captionPreferences() {
    const stored = this.setting("captionPreferences")
    if (stored === null) return defaultCaptionPreferences
    try { return captionPreferences.parse(JSON.parse(stored)) }
    catch { return defaultCaptionPreferences }
  }
  setCaptionPreferences(preferences: CaptionPreferences) {
    this.saveSetting("captionPreferences", JSON.stringify(preferences))
  }
  sharePhotosAllowed() { return this.setting("sharePhotosAllowed") === "true" }
  setSharePhotosAllowed(allowed: boolean) { this.saveSetting("sharePhotosAllowed", String(allowed)) }
  pendingCaptionEmbedding() {
    return this.db.prepare(`SELECT v.serial,p.caption FROM caption_vectors v JOIN photos p ON p.id=v.photo
      WHERE v.embedding IS NULL ORDER BY v.serial LIMIT 1`).get() as { serial: number, caption: string } | undefined
  }
  saveCaptionEmbedding(serial: number, embedding: Float32Array) {
    // A completed vector gets a new serial. In-flight results for edited or deleted captions are ignored.
    this.run(`INSERT OR REPLACE INTO caption_vectors(photo,embedding)
      SELECT photo,? FROM caption_vectors WHERE serial=? AND embedding IS NULL`,
      Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength), serial)
  }
  hasCaptionEmbeddings() {
    return !!this.db.prepare("SELECT 1 FROM caption_vectors WHERE embedding IS NOT NULL ORDER BY serial DESC LIMIT 1").get()
  }
  private similarCaptions(query: Float32Array, limit: number, where: string[], args: SQLInputValue[]) {
    const candidates: [number, number][] = []
    const vectors = this.db.prepare(`SELECT v.photo,v.embedding FROM caption_vectors v JOIN photos p ON p.id=v.photo
      WHERE v.serial<=? AND v.embedding IS NOT NULL AND ${where.join(" AND ")}`).iterate(limit, ...args)
    for (const { photo, embedding } of vectors as Iterable<{ photo: number, embedding: Uint8Array }>) {
      const bytes = embedding.byteOffset % Float32Array.BYTES_PER_ELEMENT ? Uint8Array.from(embedding) : embedding
      const vector = new Float32Array(bytes.buffer, bytes.byteOffset, textModel.dimensions)
      let similarity = 0
      for (let i = 0; i < vector.length; i++) similarity += vector[i] * query[i]
      if (similarity >= minimumCaptionSimilarity) candidates.push([photo, Math.min(1, similarity)])
    }
    candidates.sort((a, b) => b[1] - a[1] || a[0] - b[0])
    return JSON.stringify(Object.fromEntries(candidates.slice(0, 512)))
  }
  page(q: Query, embedding?: Float32Array): Result["page"] {
    const term = q.search.trim()
    const relevance = q.sort === "relevance" && term !== ""
    const sort = { new: "taken", old: "taken", name: "name COLLATE NOCASE", recent: "imported", relevance: relevance ? "score" : "taken" }[q.sort]
    const asc = relevance || q.sort === "old" || q.sort === "name", dir = asc ? "ASC" : "DESC"
    const { where, args: filterArgs } = photoFilters(q)
    const args: SQLInputValue[] = []
    // Pin the available vectors across pages while the background index is growing.
    const embeddingLimit = term && embedding
      ? q.after ? q.after.embeddingLimit : this.one<{ serial: number }>("SELECT coalesce(max(serial),0) serial FROM caption_vectors").serial
      : undefined
    let matches = "", source = "photos p"
    if (term) {
      const petTerm = term.toLowerCase()
      const species = ["cat", "cats"].includes(petTerm) ? "cat" : ["dog", "dogs"].includes(petTerm) ? "dog" : undefined
      const anyPet = petTerm === "pet" || petTerm === "pets"
      const petMatches = species || anyPet ? `UNION ALL
        SELECT f.photo, 0 FROM faces f JOIN people g ON g.id=coalesce(f.person,f.suggestion)
        WHERE f.hidden=0 AND ${species ? "g.species=?" : "g.species IS NOT NULL"}` : ""
      const indexed = Array.from(term).length >= 3
      const textMatches = indexed
        ? `SELECT rowid AS photo, ${relevance ? "bm25(photo_text)" : "0"} AS score FROM photo_text WHERE photo_text MATCH ?`
        : "SELECT rowid AS photo, 0 AS score FROM photo_text WHERE instr(lower(name||' '||caption||' '||camera||char(10)||metadata),lower(?))>0"
      // BM25 scores are negative, so indexed matches sort ahead of matches on a group name alone.
      matches = `WITH lexical AS (
        SELECT photo, min(score) AS score FROM (
          ${textMatches}
          UNION ALL
          SELECT f.photo, 0 FROM faces f JOIN people g ON g.id=f.person
          WHERE f.hidden=0 AND (instr(lower(g.name),lower(?))>0 OR
            instr(lower(g.species || ' ' || g.name),lower(?))>0 OR
            instr(lower(g.name || ' ' || g.species),lower(?))>0)
          ${petMatches}
        ) GROUP BY photo
      )`
      source += " JOIN matches ON matches.photo=p.id"
      args.push(indexed ? '"' + term.replaceAll('"', '""') + '"' : term, term, term, term)
      if (species) args.push(species)
      if (embedding && embeddingLimit !== undefined) {
        // Convert BM25 ordering to a comparable positive score before combining it with cosine similarity.
        const lexicalScore = relevance ? "0.65 * 20 / (19 + dense_rank() OVER (ORDER BY score))" : "0"
        matches += `, matches AS (
          SELECT photo, -sum(weight) AS score FROM (
            SELECT photo, ${lexicalScore} AS weight FROM lexical
            UNION ALL
            SELECT CAST(key AS INTEGER), 0.35 * value FROM json_each(?)
          ) GROUP BY photo
        )`
        args.push(this.similarCaptions(embedding, embeddingLimit, where, filterArgs))
      } else matches += ", matches AS (SELECT photo,score FROM lexical)"
    }
    args.push(...filterArgs)
    if (q.after) { where.push(`(${sort},id) ${asc ? ">" : "<"} (?,?)`); args.push(q.after.key, q.after.id) }
    const results = this.all<Photo & { key: string | number }>(`${matches}
    SELECT ${columns},${sort} AS key FROM ${source} WHERE ${where.join(" AND ")}
    ORDER BY ${sort} ${dir},id ${dir} LIMIT 97`, ...args)
    const last = results.length === 97 ? results[95] : undefined
    if (last) results.pop()
    const rows = results.map(({ key, ...photo }) => photo)
    return last ? { rows, next: { id: last.id, key: last.key, ...(embeddingLimit === undefined ? {} : { embeddingLimit }) } } : { rows }
  }
  details(id: number): Details {
    const row = this.one<Photo & { path: string, width: number, height: number, tags: string, full: string }>(
      `SELECT ${columns},path,width,height,tags,caption AS full FROM photos p WHERE id=?`, id)
    const labels = this.all<Face>("SELECT f.id,photo,person,name,crop,species FROM faces f JOIN people ON people.id=person WHERE photo=? AND hidden=0", id)
    const unclassified = this.one<{ faces: number, pets: number }>(`SELECT
      count(*) FILTER(WHERE g.species IS NULL) AS faces,
      count(*) FILTER(WHERE g.species IS NOT NULL) AS pets
      FROM faces f JOIN people g ON g.id=coalesce(f.person,f.suggestion)
      WHERE f.photo=? AND f.hidden=0 AND (f.person IS NULL OR trim(g.name)='')`, id)
    return {
      ...row, caption: row.full, tags: JSON.parse(row.tags), unclassified: { ...unclassified },
      albums: this.all<{ album: number }>("SELECT album FROM membership WHERE photo=?", id).map(r => r.album),
      labels: labels.filter(f => !f.species), pets: labels.filter(f => f.species)
    }
  }
  summary(): Summary {
    const groups = this.all<Person>(`WITH members AS (
      SELECT person AS id,photo,crop,0 AS pending FROM faces WHERE person IS NOT NULL AND hidden=0
      UNION ALL SELECT suggestion,photo,crop,1 FROM faces WHERE suggestion IS NOT NULL AND hidden=0
    )
    SELECT g.id,g.name,g.species,count(DISTINCT photo) FILTER(WHERE pending=0) count,sum(pending) pending,
     coalesce(max(crop) FILTER(WHERE pending=0),max(crop)) avatar
    FROM people g JOIN members m ON m.id=g.id GROUP BY g.id ORDER BY pending DESC,g.name COLLATE NOCASE,g.id`)
    const people = groups.filter(g => !g.species), pets = groups.filter(g => g.species)
    return {
      ...this.one<Pick<Summary, "total" | "fav" | "empty" | "hidden" | "hiddenPets">>(`
    SELECT count(*) total,coalesce(sum(favourite),0) fav,count(*) FILTER(WHERE caption='') empty,
    (SELECT count(*) FROM faces f JOIN people g ON g.id=coalesce(f.person,f.suggestion) WHERE f.hidden=1 AND g.species IS NULL) hidden,
    (SELECT count(*) FROM faces f JOIN people g ON g.id=coalesce(f.person,f.suggestion) WHERE f.hidden=1 AND g.species IS NOT NULL) hiddenPets FROM photos`),
      albums: this.all(`SELECT a.id,a.name,count(m.photo) count,p.hash FROM albums a LEFT JOIN membership m ON m.album=a.id
      LEFT JOIN photos p ON p.id=m.photo GROUP BY a.id ORDER BY a.name`),
      people, pets, pending: people.reduce((total, group) => total + group.pending, 0),
      pendingPets: pets.reduce((total, group) => total + group.pending, 0)
    }
  }
  groupFaces({ group, after }: Input<"groupFaces">): Result["groupFaces"] {
    const faces = this.all<GroupFace>(`SELECT f.id,f.crop,f.pending,p.name,p.hash FROM (
      SELECT id,crop,photo,0 AS pending FROM faces WHERE person=? AND hidden=0
      UNION ALL SELECT id,crop,photo,1 FROM faces WHERE suggestion=? AND hidden=0
    ) f JOIN photos p ON p.id=f.photo
    WHERE (f.pending,f.id)<(?,?) ORDER BY f.pending DESC,f.id DESC LIMIT 97`,
      group, group, after?.pending ?? 2, after?.id ?? 0)
    if (faces.length <= 96) return { faces }
    faces.pop()
    const { pending, id } = faces[95]
    return { faces, next: { pending, id } }
  }
  hiddenFaces({ after, pets }: Input<"hiddenFaces">): Result["hiddenFaces"] {
    const faces = this.all<FacePreview>(`SELECT f.id,f.crop,p.name,p.hash FROM faces f
      JOIN people g ON g.id=coalesce(f.person,f.suggestion) JOIN photos p ON p.id=f.photo
      WHERE f.hidden=1 AND g.species IS ${pets ? "NOT " : ""}NULL AND f.id<? ORDER BY f.id DESC LIMIT 97`,
      after ?? Number.MAX_SAFE_INTEGER)
    if (faces.length <= 96) return { faces }
    faces.pop()
    return { faces, next: faces[95].id }
  }
  restoreFace(id: number) {
    this.run("UPDATE faces SET hidden=0 WHERE id=? AND hidden=1", id)
  }
  confirmGroup(group: number) {
    this.run("UPDATE faces SET person=suggestion,suggestion=NULL,score=NULL WHERE suggestion=? AND hidden=0", group)
  }
  hideGroup(group: number) {
    this.run("UPDATE faces SET hidden=1 WHERE (person=? OR suggestion=?) AND hidden=0", group, group)
  }
  moveFaces({ group, faces, to }: Input<"moveFaces">) {
    return this.transaction(() => {
      const selected = JSON.stringify(faces)
      const members = "id IN (SELECT value FROM json_each(?)) AND (person=? OR suggestion=?) AND hidden=0"
      const { count } = this.one<{ count: number }>(`SELECT count(*) count FROM faces WHERE ${members}`, selected, group, group)
      if (count !== new Set(faces).size) throw Error("Some selected faces have moved. Reopen the group and try again.")
      if (to === "hidden") {
        this.run(`UPDATE faces SET hidden=1 WHERE ${members}`, selected, group, group)
        return []
      }
      if (to === null) {
        const removed = this.all<{ crop: string | null }>(`DELETE FROM faces WHERE ${members} RETURNING crop`, selected, group, group)
        this.removeEmptyPeople()
        return removed
      }
      const target = this.groupDestination(this.groupSpecies(group), to)
      this.run(`UPDATE faces SET person=?,suggestion=NULL,score=NULL WHERE ${members}`, target, selected, group, group)
      this.removeEmptyPeople()
      return []
    })
  }
  addAlbumPhoto(album: number, photo: number) {
    return Number(this.db.prepare("INSERT OR IGNORE INTO membership VALUES(?,?)").run(album, photo).changes)
  }
  membership(input: Input<"membership">) {
    this.transaction(() => input.ids.forEach(id => {
      if (input.add) this.addAlbumPhoto(input.album, id)
      else this.run("DELETE FROM membership WHERE album=? AND photo=?", input.album, id)
    }))
  }
  assign({ face, person }: Input<"assign">) {
    this.transaction(() => {
      if (person === null) this.run("DELETE FROM faces WHERE id=?", face)
      else {
        const { groupId } = this.one<{ groupId: number }>("SELECT coalesce(person,suggestion) groupId FROM faces WHERE id=?", face)
        const target = this.groupDestination(this.groupSpecies(groupId), person)
        this.run("UPDATE faces SET person=?,suggestion=NULL,score=NULL WHERE id=?", target, face)
      }
      this.removeEmptyPeople()
    })
  }
  private removeEmptyPeople() {
    this.db.exec(`DELETE FROM people WHERE NOT EXISTS(SELECT 1 FROM faces WHERE person=people.id)
      AND NOT EXISTS(SELECT 1 FROM faces WHERE suggestion=people.id)`)
  }
  merge({ from, to }: Input<"merge">) {
    if (from === to) throw Error("Choose another group")
    this.transaction(() => {
      this.groupDestination(this.groupSpecies(from), to)
      this.run("UPDATE faces SET person=? WHERE person=?", to, from)
      this.run("UPDATE faces SET suggestion=? WHERE suggestion=?", to, from)
      this.run("DELETE FROM people WHERE id=?", from)
    })
  }
  private groupSpecies(group: number) {
    return this.one<{ species: PetSpecies | null }>("SELECT species FROM people WHERE id=?", group).species
  }
  private groupDestination(species: PetSpecies | null, to: number | "new") {
    if (to === "new") return this.run("INSERT INTO people(species) VALUES(?)", species)
    if (this.groupSpecies(to) !== species) throw Error("Choose another group of the same type")
    return to
  }
}
