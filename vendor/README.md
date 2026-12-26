`firebase.bundle.js` is built from `firebase.entry.js` (Firebase JS SDK 12.19.0, Apache-2.0):

    npm i firebase@12.19.0 esbuild
    npx esbuild firebase.entry.js --bundle --minify --format=iife --target=chrome70 --legal-comments=none --outfile=firebase.bundle.js
