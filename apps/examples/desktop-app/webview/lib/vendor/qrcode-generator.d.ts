// Types for ./qrcode-generator.js (vendored qrcode-generator 1.4.4, MIT,
// (c) Kazuhiko Arase). Based on the package's own declaration file.

type TypeNumber = 0 | number;
type ErrorCorrectionLevel = "L" | "M" | "Q" | "H";
type Mode = "Numeric" | "Alphanumeric" | "Byte" | "Kanji";

interface QRCodeFactory {
	(typeNumber: TypeNumber, errorCorrectionLevel: ErrorCorrectionLevel): QRCode;
	stringToBytes(s: string): number[];
}

interface QRCode {
	addData(data: string, mode?: Mode): void;
	make(): void;
	getModuleCount(): number;
	isDark(row: number, col: number): boolean;
	createSvgTag(cellSize?: number, margin?: number): string;
	createSvgTag(opts?: {
		cellSize?: number;
		margin?: number;
		scalable?: boolean;
	}): string;
}

declare const qrcode: QRCodeFactory;
export default qrcode;
