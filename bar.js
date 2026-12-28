//Horizontal bar for the image of an embed: separates it from the footer, and gives the same width to all of them
module.exports = function(color) {
    return {url: `https://singlecolorimage.com/get/${color.toString(16).padStart(6, "0")}/3763x40`};
}
