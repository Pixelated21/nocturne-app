/** Builds ZIP files byte by byte, so tests can also build the hostile ones. */
import { crc32, deflateRawSync } from "node:zlib";

export type Entry = {
	name: string;
	data: string | Uint8Array;
	encrypted?: boolean;
	/** The uncompressed size the archive claims, when it should lie. */
	claimedSize?: number;
};

export function zip(entries: Entry[]): Uint8Array {
	const locals: Buffer[] = [];
	const central: Buffer[] = [];
	let offset = 0;
	for (const entry of entries) {
		const name = Buffer.from(entry.name);
		const data = Buffer.from(entry.data);
		const packed = deflateRawSync(data);
		const flags = entry.encrypted ? 0x801 : 0x800;
		const size = entry.claimedSize ?? data.length;
		// version, flags, method (deflate), time, date, crc, sizes, name and extra length
		const fields = Buffer.alloc(26);
		fields.writeUInt16LE(20, 0);
		fields.writeUInt16LE(flags, 2);
		fields.writeUInt16LE(8, 4);
		fields.writeUInt32LE(crc32(data), 10);
		fields.writeUInt32LE(packed.length, 14);
		fields.writeUInt32LE(size, 18);
		fields.writeUInt16LE(name.length, 22);

		const local = Buffer.concat([Buffer.from("PK\x03\x04"), fields, name, packed]);
		const head = Buffer.alloc(6);
		head.write("PK\x01\x02");
		head.writeUInt16LE(20, 4);
		const tail = Buffer.alloc(14);
		tail.writeUInt32LE(offset, 10);
		central.push(Buffer.concat([head, fields, tail, name]));
		locals.push(local);
		offset += local.length;
	}
	const directory = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.write("PK\x05\x06");
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
