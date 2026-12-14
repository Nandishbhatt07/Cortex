"""Plain text extraction. Run in a short-lived subprocess with a deadline."""
import io
import sys

MAX_CHARS = 100_000


class InvalidDocument(Exception):
    pass


def extract(data: bytes, pdf: bool) -> str:
    if pdf:
        from pypdf import PdfReader

        if not data.startswith(b"%PDF-"):
            raise InvalidDocument("Invalid PDF header.")
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise InvalidDocument("Remove the PDF password before uploading.")
        if len(reader.pages) > 100:
            raise InvalidDocument("PDFs can have up to 100 pages.")
        pages = []
        size = 0
        for page in reader.pages:
            content = page.extract_text() or ""
            size += len(content)
            if size > MAX_CHARS:
                raise InvalidDocument("Extracted text exceeds 100,000 characters.")
            pages.append(content.strip())
        text = "\n\n".join(pages)
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise InvalidDocument("Save the file as UTF-8 plain text.") from None
    if not text.strip():
        raise InvalidDocument("No readable text. Scanned PDFs need OCR first." if pdf else "Empty text file.")
    if len(text) > MAX_CHARS:
        raise InvalidDocument("Extracted text exceeds 100,000 characters.")
    if any(ord(c) < 32 and c not in "\n\r\t\f" for c in text):
        raise InvalidDocument("Unsupported control characters in document.")
    return text


if __name__ == "__main__":
    try:
        text = extract(sys.stdin.buffer.read(), sys.argv[1] == "pdf")
        sys.stdout.buffer.write(text.encode("utf-8"))
    except InvalidDocument as exc:
        sys.stdout.buffer.write(str(exc).encode("utf-8"))
        sys.exit(2)
    except Exception:
        sys.exit(1)
