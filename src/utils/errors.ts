export function textResult(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    isError,
  };
}

export function imageResult(base64: string, mimeType: string, alt?: string) {
  return {
    content: [
      {
        type: "image" as const,
        data: base64,
        mimeType,
      },
      ...(alt ? [{ type: "text" as const, text: alt }] : []),
    ],
  };
}
