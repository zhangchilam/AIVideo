import jwt from 'jsonwebtoken';

console.log('typeof jwt', typeof jwt);
console.log('keys', jwt && typeof jwt === 'object' ? Object.keys(jwt) : []);
console.log('typeof jwt.sign', typeof jwt?.sign);
console.log('typeof jwt.verify', typeof jwt?.verify);

