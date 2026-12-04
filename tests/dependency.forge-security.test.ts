import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const extensionRequire = createRequire(resolve("apps/chrome-extension/package.json"));
const webExtRequire = createRequire(extensionRequire.resolve("web-ext"));
const adbRequire = createRequire(webExtRequire.resolve("@devicefarmer/adbkit"));
const forge = adbRequire("node-forge");

it("rejects multi-prime RSA keys instead of silently using two primes", () => {
  const { asn1 } = forge;
  // Textbook RSA values, used only to exercise parsing, never for encryption.
  const makeKey = (version: number) =>
    asn1.create(
      asn1.Class.UNIVERSAL,
      asn1.Type.SEQUENCE,
      true,
      [version, 3233, 17, 2753, 61, 53, 53, 49, 38].map((value) =>
        asn1.create(
          asn1.Class.UNIVERSAL,
          asn1.Type.INTEGER,
          false,
          asn1.integerToDer(value).getBytes(),
        ),
      ),
    );
  expect(() => forge.pki.privateKeyFromAsn1(makeKey(0))).not.toThrow();
  expect(() => forge.pki.privateKeyFromAsn1(makeKey(1))).toThrow(/two-prime/);
  const extraPrimes = makeKey(0);
  extraPrimes.value.push(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, []));
  expect(() => forge.pki.privateKeyFromAsn1(extraPrimes)).toThrow(/two-prime/);
});
