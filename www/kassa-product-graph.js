(function(window, document) {
  var seriesId='purchase-network';
  var minZoom=0.35;
  var maxZoom=4;
  var number=new Intl.NumberFormat();

  function makeNetwork(purchases) {
    var nodes=new Map();
    function node(kind, name) {
      var id=kind+':'+name;
      if(!nodes.has(id)) nodes.set(id,{id:id,kind:kind,name:name,index:nodes.size,connections:[]});
      return nodes.get(id);
    }
    var edges=purchases.map(function(purchase) {
      var buyer=node('User',purchase.account);
      var item=node('Product',purchase.product);
      buyer.connections.push({node:item,units:purchase.units});
      item.connections.push({node:buyer,units:purchase.units});
      return {source:buyer.id,target:item.id,value:purchase.units,
        lineStyle:{width:Math.min(6,0.7+Math.sqrt(purchase.units)*0.5)}};
    });
    var people=0;
    nodes.forEach(function(entry) {
      if(entry.kind === 'User') people++;
      entry.connections.sort(function(a,b) { return b.units-a.units || a.node.name.localeCompare(b.node.name); });
    });
    return {nodes:nodes,edges:edges,people:people,products:nodes.size-people};
  }

  function options(network, colors) {
    var motion=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var graphNodes=Array.from(network.nodes.values(),function(node) {
      var isProduct=node.kind === 'Product';
      return {id:node.id,name:node.name,kind:node.kind,value:node.connections.length,
        category:isProduct ? 1 : 0,symbol:isProduct ? 'roundRect' : 'circle',
        symbolSize:Math.min(40,13+Math.sqrt(node.connections.length)*4)};
    });
    return {
      animation:false,backgroundColor:colors.background,
      color:[colors.users,colors.products],
      aria:{enabled:true,label:{enabled:true,description:'Network of users and products from the past three months. Search or select a node to list its purchase connections.'}},
      tooltip:{trigger:'item',triggerOn:'mousemove',renderMode:'richText',confine:true,
        backgroundColor:colors.background,borderColor:colors.line,textStyle:{color:colors.ink,fontSize:13},
        formatter:function(event) {
          if(event.dataType === 'edge') {
            return network.nodes.get(event.data.source).name+' → '+network.nodes.get(event.data.target).name+
              '\n'+number.format(event.data.value)+' units';
          }
          return event.data.name+'\n'+event.data.kind+' · '+number.format(event.data.value)+' connections';
        }},
      series:[{id:seriesId,type:'graph',layout:'force',roam:true,draggable:true,zoom:1,
        scaleLimit:{min:minZoom,max:maxZoom},selectedMode:'single',
        left:'9%',right:'9%',top:'9%',bottom:'9%',
        force:{initLayout:'circular',repulsion:[95,220],edgeLength:[38,125],gravity:0.14,friction:0.6,layoutAnimation:motion},
        categories:[{name:'User'},{name:'Product'}],data:graphNodes,links:network.edges,
        label:{show:true,position:'right',color:colors.ink,fontSize:12,textBorderWidth:3,textBorderColor:colors.background},
        labelLayout:{hideOverlap:true},
        itemStyle:{borderColor:colors.background,borderWidth:2},
        lineStyle:{color:colors.edge,opacity:0.42},
        emphasis:{focus:'adjacency',label:{show:true,color:colors.ink},lineStyle:{opacity:0.95}},
        select:{label:{show:true,color:colors.ink,fontWeight:700},itemStyle:{borderColor:colors.ink,borderWidth:3}},
      }],
    };
  }

  function render(dialog, content, report, engine, element) {
    var network=makeNetwork(report.links);
    var styles=window.getComputedStyle(dialog);
    var colors={background:styles.getPropertyValue('--chart-background').trim(),ink:styles.getPropertyValue('--chart-ink').trim(),
      line:styles.getPropertyValue('--chart-line').trim(),edge:styles.getPropertyValue('--chart-muted').trim(),
      users:styles.getPropertyValue('--chart-units').trim(),products:styles.getPropertyValue('--chart-revenue').trim()};
    var toolbar=element('div',{class:'product-graph-toolbar'});
    var legend=element('div',{class:'product-graph-legend','aria-label':'Node types'});
    legend.appendChild(element('span',{class:'product-graph-user',text:number.format(network.people)+' users'}));
    legend.appendChild(element('span',{class:'product-graph-item',text:number.format(network.products)+' products'}));
    legend.appendChild(element('span',{text:number.format(network.edges.length)+' connections'}));
    var zoomControls=element('div',{class:'product-graph-zoom'});
    var zoom=element('input',{type:'range',id:'ProductGraphZoom',min:minZoom*100,max:maxZoom*100,value:100,step:1});
    var zoomValue=element('output',{'for':'ProductGraphZoom','aria-hidden':'true',text:'100%'});
    var reset=element('button',{type:'button',class:'sales-chart-control',text:'Reset view'});
    [element('label',{'for':'ProductGraphZoom',text:'Zoom'}),zoom,zoomValue,reset].forEach(function(control) {
      zoomControls.appendChild(control);
    });
    toolbar.appendChild(legend);
    toolbar.appendChild(zoomControls);

    var layout=element('div',{class:'product-graph-layout'});
    var plot=element('div',{class:'product-graph-plot',role:'img','aria-label':'User and product buying network'});
    var sidebar=element('aside',{class:'product-graph-sidebar','aria-label':'Explore connections'});
    var search=element('input',{type:'search',placeholder:'Find a user or product','aria-label':'Find a user or product',
      autocomplete:'off',spellcheck:'false'});
    var title=element('h3',{class:'product-graph-connections',role:'status'});
    var list=element('div',{class:'product-graph-list'});
    [search,title,list].forEach(function(control) { sidebar.appendChild(control); });
    layout.appendChild(plot);
    layout.appendChild(sidebar);
    content.replaceChildren(toolbar,layout,element('p',{class:'sales-chart-hint',
      text:'Drag to move or rearrange nodes. Use the slider or pinch to zoom. Thicker lines mean more units bought.'}));

    var chart=engine.init(plot,null,{renderer:'canvas',useCoarsePointer:true,pointerSize:28,
      devicePixelRatio:Math.min(window.devicePixelRatio || 1,2)});
    var selected=null;
    var alphabetical=Array.from(network.nodes.values()).sort(function(a,b) { return a.name.localeCompare(b.name); });

    function select(node) {
      chart.dispatchAction({type:'downplay',seriesId:seriesId});
      chart.dispatchAction({type:'select',seriesId:seriesId,dataType:'node',dataIndex:node.index});
      chart.dispatchAction({type:'highlight',seriesId:seriesId,dataType:'node',dataIndex:node.index});
      selected=node;
      search.value='';
      updateConnections();
    }

    function updateConnections() {
      var query=search.value.trim().toLowerCase();
      var rows=[];
      if(query) {
        rows=alphabetical.filter(function(node) { return node.name.toLowerCase().includes(query); }).map(function(node) { return {node:node}; });
        title.textContent=rows.length ? number.format(rows.length)+' matches' : 'No matching users or products';
      } else if(selected) {
        rows=selected.connections;
        title.textContent=selected.name+' · '+(selected.kind === 'Product' ? 'buyers' : 'products');
      } else {
        title.textContent='Tap a node to see its connections';
      }
      list.replaceChildren();
      rows.forEach(function(row) {
        var button=element('button',{type:'button',class:'sales-chart-control product-graph-result'});
        button.appendChild(element('span',{text:row.node.name}));
        button.appendChild(element('small',{text:row.units === undefined ? row.node.kind : number.format(row.units)+' units'}));
        button.addEventListener('click',function() { select(row.node); });
        list.appendChild(button);
      });
      list.scrollTop=0;
    }

    function currentZoom() {
      return chart.getModel().getSeriesByIndex(0).get('zoom');
    }

    function displayZoom() {
      var percent=Math.round(currentZoom()*100);
      zoom.value=percent;
      zoomValue.textContent=percent+'%';
      zoom.setAttribute('aria-valuetext',percent+' percent');
    }

    search.addEventListener('input',updateConnections);
    search.addEventListener('keydown',function(event) {
      if(event.key === 'Enter' && search.value.trim() && list.firstElementChild) {
        event.preventDefault();
        list.firstElementChild.click();
      }
    });
    zoom.addEventListener('input',function() {
      chart.dispatchAction({type:'graphRoam',seriesId:seriesId,zoom:Number(zoom.value)/100/currentZoom(),
        originX:chart.getWidth()/2,originY:chart.getHeight()/2});
      displayZoom();
    });
    reset.addEventListener('click',function() {
      chart.setOption({series:[{id:seriesId,center:null,zoom:1}]});
      displayZoom();
    });
    chart.on('graphRoam',displayZoom);
    chart.on('click',function(event) {
      if(event.dataType === 'node' && network.nodes.has(event.data.id)) select(network.nodes.get(event.data.id));
    });
    chart.getZr().on('click',function(event) {
      if(event.target || !selected) return;
      chart.dispatchAction({type:'downplay',seriesId:seriesId});
      chart.dispatchAction({type:'unselect',seriesId:seriesId,dataType:'node',dataIndex:selected.index});
      selected=null;
      search.value='';
      updateConnections();
    });
    var observer=window.ResizeObserver ? new window.ResizeObserver(function() {
      var width=plot.clientWidth;
      var height=plot.clientHeight;
      if(dialog.open && width && height && (width !== chart.getWidth() || height !== chart.getHeight())) chart.resize();
    }) : null;
    dialog.addEventListener('close',function() {
      if(observer) observer.disconnect();
      chart.dispose();
    },{once:true});
    chart.setOption(options(network,colors));
    if(observer) observer.observe(plot);
    displayZoom();
    updateConnections();
  }

  function open(report, element) {
    if(document.querySelector('.product-graph-dialog[open]')) return;
    var dialog=element('dialog',{class:'sales-chart-dialog product-graph-dialog','aria-labelledby':'ProductGraphTitle'});
    var header=element('header',{class:'sales-chart-header'});
    var title=element('div');
    title.appendChild(element('h2',{id:'ProductGraphTitle',text:'Product graph'}));
    title.appendChild(element('p',{text:'Past three months · through '+report.as_of.slice(0,10)}));
    var close=element('button',{type:'button',class:'sales-chart-control sales-chart-close',text:'Close',autofocus:''});
    close.addEventListener('click',function() { dialog.close(); });
    header.appendChild(title);
    header.appendChild(close);
    var content=element('div',{class:'sales-chart-content'});
    var loading=element('p',{class:'sales-chart-status',role:'status',text:'Loading graph…'});
    content.appendChild(loading);
    dialog.appendChild(header);
    dialog.appendChild(content);
    dialog.addEventListener('close',function() { dialog.remove(); },{once:true});
    document.body.appendChild(dialog);
    dialog.showModal();
    if(!report.links || !report.links.length) {
      loading.textContent=report.links ? 'No completed purchases in the past three months.' : 'Purchase history is unavailable.';
      return;
    }
    window.HackBankSalesChart.loadLibrary().then(function(engine) {
      if(dialog.open) render(dialog,content,report,engine,element);
    }).catch(function(error) {
      console.error('Product graph failed',error);
      loading.textContent='Could not display the product graph.';
      content.replaceChildren(loading);
    });
  }

  window.HackBankProductGraph={open:open};
})(window, document);
