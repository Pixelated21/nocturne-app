/**
 * The safe upload reader, ARCHITECTURE.md §11.1: a ZIP or a CSV in memory, never
 * written to disk, with every size counted as it is produced.
 */
import { type Entry, fromBuffer, type ZipFile } from "yauzl";

import { ApiError } from "../../http/errors";

export const maxUploadBytes = 5 * 1024 * 1024;
const maxInflatedBytes = 25 * 1024 * 1024;
const maxEntries = 200;
const archiveName = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/i;

export const invalid = (message: string) => new ApiError("VALIDATION", message);
export const tooLarge = (message: string) => new ApiError("PAYLOAD_TOO_LARGE", message);

export type ImportFile = { name: string; bytes: Buffer };

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

function checkText(bytes: Buffer) {
	if (bytes.includes(0)) throw invalid("This is not a ZIP or CSV file.");
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		throw invalid("The file is not valid UTF-8 text.");
	}
}

/**
 * The wanted files of an upload: the named entries at a ZIP's root, or the upload
 * itself when it is one of them. Anything else in a ZIP is never inflated.
 */
export async function readUpload(
	upload: Uint8Array,
	filename: string,
	wanted: readonly string[],
): Promise<ImportFile[]> {
	const bytes = Buffer.from(upload.buffer, upload.byteOffset, upload.byteLength);
	const names = `${wanted.slice(0, -1).join(", ")} or ${wanted.at(-1)}`;
	if (!isZip(bytes)) {
		checkText(bytes);
		const name = filename.toLowerCase();
		if (!wanted.includes(name)) {
			throw invalid(`Upload the export ZIP, or one file from it named ${names}.`);
		}
		return [{ name, bytes }];
	}
	const files = await unzip(bytes, wanted).catch((error) => {
		if (error instanceof ApiError) throw error;
		throw invalid("The ZIP is damaged or holds an unsafe file name.");
	});
	if (files.length === 0) throw invalid(`The ZIP has none of ${names} at its top level.`);
	for (const file of files) {
		if (isZip(file.bytes)) throw invalid("The ZIP has another archive inside it.");
		checkText(file.bytes);
	}
	return files;
}

function unzip(bytes: Buffer, wanted: readonly string[]) {
	return new Promise<ImportFile[]>((resolve, reject) => {
		const options = { lazyEntries: true, validateEntrySizes: true };
		fromBuffer(bytes, options, (error, archive) => {
			if (error) return reject(error);
			if (archive.entryCount > maxEntries) {
				return reject(invalid(`The ZIP holds more than ${maxEntries} files.`));
			}
			const files: ImportFile[] = [];
			let claimed = 0;
			let inflated = 0;
			const overLimit = () => tooLarge("The ZIP unpacks to more than 25 MB.");

			const take = async (entry: Entry) => {
				if (entry.generalPurposeBitFlag & 1) {
					throw invalid("The ZIP is password protected.");
				}
				if (archiveName.test(entry.fileName)) {
					throw invalid("The ZIP has another archive inside it.");
				}
				claimed += entry.uncompressedSize;
				if (claimed > maxInflatedBytes) throw overLimit();
				if (!wanted.includes(entry.fileName)) return;
				if (files.some((file) => file.name === entry.fileName)) {
					throw invalid(`The ZIP holds ${entry.fileName} twice.`);
				}
				const chunks: Buffer[] = [];
				for await (const chunk of await open(archive, entry)) {
					inflated += (chunk as Buffer).length;
					if (inflated > maxInflatedBytes) throw overLimit();
					chunks.push(chunk as Buffer);
				}
				files.push({ name: entry.fileName, bytes: Buffer.concat(chunks) });
			};

			archive.on("error", reject);
			archive.on("end", () => resolve(files));
			archive.on("entry", (entry: Entry) => {
				take(entry).then(() => archive.readEntry(), reject);
			});
			archive.readEntry();
		});
	});
}

const open = (archive: ZipFile, entry: Entry) =>
	new Promise<NodeJS.ReadableStream>((resolve, reject) => {
		archive.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream)));
	});
