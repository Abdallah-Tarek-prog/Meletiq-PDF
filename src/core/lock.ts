// Puts a password on a file about to be saved. The PDF writer locks its streams but leaves text such as
// comments, link addresses and names as it is, while the file says everything is locked. Readers would then
// unlock that plain text into nonsense, so it is locked here.

import { PDFArray, PDFDict, PDFHexString, PDFName, PDFStream, PDFString, type PDFDocument } from '@cantoo/pdf-lib';

/** Call this last: text added to the file afterwards stays plain. The file must be saved without object streams. */
export function lock(doc: PDFDocument, options: Parameters<PDFDocument['encrypt']>[0]) {
  doc.encrypt(options);
  const { context } = doc, security = context.security!;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (ref === context.trailerInfo.Encrypt) continue; // It is what unlocks the rest.
    const seal = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    const sealed = (o: unknown): PDFHexString | undefined => {
      if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(Array.from(seal(o.asBytes()), b => b.toString(16).padStart(2, '0')).join(''));
      if (o instanceof PDFStream) sealed(o.dict);
      else if (o instanceof PDFArray) o.asArray().forEach((v, i) => { const s = sealed(v); if (s) o.set(i, s); });
      else if (o instanceof PDFDict) {
        // The digital signature itself is never locked.
        const signature = o.has(PDFName.of('ByteRange'));
        for (const [key, v] of o.entries()) { const s = signature && key === PDFName.of('Contents') ? undefined : sealed(v); if (s) o.set(key, s); }
      }
      return undefined;
    };
    const s = sealed(object);
    if (s) context.assign(ref, s);
  }
}
