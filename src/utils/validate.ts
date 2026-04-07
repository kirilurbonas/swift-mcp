const DEVICE_ID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SWIFT_IDENTIFIER_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SWIFT_MODULE_REGEX = /^[A-Za-z_][A-Za-z0-9_.]*$/;

export function isValidDeviceId(id: string): boolean {
  return id === "booted" || DEVICE_ID_REGEX.test(id);
}

export function isValidSwiftIdentifier(name: string): boolean {
  return SWIFT_IDENTIFIER_REGEX.test(name);
}

export function isValidSwiftModule(name: string): boolean {
  return SWIFT_MODULE_REGEX.test(name);
}
