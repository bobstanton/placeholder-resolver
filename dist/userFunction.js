export function compileUserFunction(source, argNames) {
    return new Function(...argNames, `"use strict";\n${source}`);
}
//# sourceMappingURL=userFunction.js.map