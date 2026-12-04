import { cartridges } from './cartridges.mjs';

console.log(
    JSON.stringify(
        cartridges(process.argv[2]).map(({ manifest }) => manifest),
        null,
        2,
    ),
);
