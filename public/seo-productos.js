// Datos estructurados (schema.org) de los productos en stock, para que Google los entienda.
// Se agregan cuando la página termina de cargar el stock.
(function () {
  var BASE = "https://www.iphoneneuquen.com";
  function nombre(p) {
    var m = String(p.modelo || "").trim();
    var esIphone = !p.categoria || /iphone/i.test(p.categoria);
    m = m.replace(/promax|pm$/i, " Pro Max").replace(/pro$/i, " Pro").replace(/plus$/i, " Plus").replace(/\s+/g, " ").trim();
    var cap = p.capacidad ? " " + String(p.capacidad).toUpperCase() : "";
    var col = p.color ? " " + String(p.color).trim().toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : "";
    return (esIphone && !/^iphone/i.test(m) ? "iPhone " : "") + m + cap + col;
  }
  window.seoProductos = function (items, usado, ruta) {
    try {
      var lista = (items || []).slice(0, 60).map(function (p, i) {
        var precio = Number(p.precio_usd_publico || p.precio_usd || 0);
        var prod = {
          "@type": "Product",
          name: nombre(p) + (usado ? " usado" : ""),
          brand: { "@type": "Brand", name: /samsung/i.test(p.modelo + p.categoria) ? "Samsung" : "Apple" },
          itemCondition: usado ? "https://schema.org/UsedCondition" : "https://schema.org/NewCondition",
        };
        if (p.imagen) prod.image = p.imagen;
        if (usado && p.bateria) prod.description = "Batería " + p.bateria + (p.estado ? ". Estado: " + p.estado : "") + ". Neuquén Capital.";
        if (precio) prod.offers = {
          "@type": "Offer", price: precio, priceCurrency: "USD",
          availability: "https://schema.org/InStock",
          url: BASE + ruta,
          seller: { "@type": "MobilePhoneStore", name: "Dr.iPhone" },
          areaServed: "Neuquén",
        };
        return { "@type": "ListItem", position: i + 1, item: prod };
      });
      var s = document.getElementById("ld-productos") || document.createElement("script");
      s.type = "application/ld+json"; s.id = "ld-productos";
      s.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "ItemList", itemListElement: lista });
      document.head.appendChild(s);
    } catch (e) {}
  };
})();
