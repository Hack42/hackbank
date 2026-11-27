(function(window) {
  var seriesId='purchase-network';
  var minZoom=0.35;
  var maxZoom=4;
  var number=new Intl.NumberFormat();
  var periods=[['30d','30 days'],['90d','90 days'],['1y','1 year'],['3y','3 years']];
  var nodeTypes={
    Member:{category:0,symbol:'circle',style:'product-graph-member',plural:'members'},
    Guest:{category:1,symbol:'diamond',style:'product-graph-guest',plural:'guests'},
    Product:{category:2,symbol:'roundRect',style:'product-graph-item',plural:'products'},
  };

  function makeNetwork(purchases, members) {
    var nodes=new Map();
    function node(kind, name) {
      var id=kind+':'+name;
      if(!nodes.has(id)) nodes.set(id,{id:id,kind:kind,name:name,connections:[]});
      return nodes.get(id);
    }
    var edges=purchases.map(function(purchase) {
      var buyer=node(members.has(purchase.account) ? 'Member' : 'Guest',purchase.account);
      var item=node('Product',purchase.product);
      buyer.connections.push({node:item,units:purchase.units});
      item.connections.push({node:buyer,units:purchase.units});
      return {source:buyer.id,target:item.id,value:purchase.units,
        lineStyle:{width:Math.min(6,0.7+Math.sqrt(purchase.units)*0.5)}};
    });
    var counts={Member:0,Guest:0,Product:0};
    nodes.forEach(function(entry) {
      counts[entry.kind]++;
      entry.connections.sort(function(a,b) { return b.units-a.units || a.node.name.localeCompare(b.node.name); });
    });
    return {nodes:nodes,edges:edges,counts:counts};
  }

  function options(network, colors, plotSize) {
    var spacing=Math.PI * plotSize * 0.65 / network.nodes.size;
    var ordered=Array.from(network.nodes.values()).sort(function(a,b) {
      return nodeTypes[a.kind].category-nodeTypes[b.kind].category || a.name.localeCompare(b.name);
    });
    var graphNodes=ordered.map(function(node,index) {
      node.index=index;
      var type=nodeTypes[node.kind];
      return {id:node.id,name:node.name,kind:node.kind,value:node.connections.length,
        category:type.category,symbol:type.symbol,
        symbolSize:Math.max(3,Math.min(40,13+Math.sqrt(node.connections.length)*4,spacing))};
    });
    return {
      animation:false,backgroundColor:colors.background,
      color:[colors.members,colors.guests,colors.products],
      aria:{enabled:true,label:{enabled:true,description:'Purchase network with blue circles for members, green diamonds for guests, and orange rectangles for products. Search or select a node to list its connections.'}},
      tooltip:{trigger:'item',triggerOn:'mousemove',renderMode:'richText',confine:true,
        backgroundColor:colors.background,borderColor:colors.line,textStyle:{color:colors.ink,fontSize:13},
        formatter:function(event) {
          if(event.dataType === 'edge') {
            return network.nodes.get(event.data.source).name+' → '+network.nodes.get(event.data.target).name+
              '\n'+number.format(event.data.value)+' units';
          }
          return event.data.name+'\n'+event.data.kind+' · '+number.format(event.data.value)+' connections';
        }},
      series:[{id:seriesId,type:'graph',layout:'circular',roam:true,draggable:true,zoom:1,
        scaleLimit:{min:minZoom,max:maxZoom},selectedMode:'single',
        left:'14%',right:'14%',top:'14%',bottom:'14%',
        circular:{rotateLabel:true},
        categories:Object.keys(nodeTypes).map(function(kind) { return {name:kind}; }),data:graphNodes,links:network.edges,
        label:{show:true,position:'right',color:colors.ink,fontSize:12,textBorderWidth:3,textBorderColor:colors.background},
        labelLayout:{hideOverlap:true},
        itemStyle:{borderColor:colors.background,borderWidth:2},
        lineStyle:{color:colors.edge,opacity:Math.min(0.42,120/network.edges.length),curveness:0.12},
        emphasis:{focus:'adjacency',label:{show:true,color:colors.ink},lineStyle:{opacity:0.95}},
        select:{label:{show:true,color:colors.ink,fontWeight:700},itemStyle:{borderColor:colors.ink,borderWidth:3}},
      }],
    };
  }

  function render(screen, content, links, members, engine, element) {
    var network=makeNetwork(links,members);
    var styles=window.getComputedStyle(screen);
    var colors={background:styles.getPropertyValue('--chart-background').trim(),ink:styles.getPropertyValue('--chart-ink').trim(),
      line:styles.getPropertyValue('--chart-line').trim(),edge:styles.getPropertyValue('--chart-muted').trim(),
      members:styles.getPropertyValue('--chart-units').trim(),guests:styles.getPropertyValue('--chart-accounts').trim(),
      products:styles.getPropertyValue('--chart-revenue').trim()};
    var toolbar=element('div',{class:'product-graph-toolbar'});
    var legend=element('div',{class:'product-graph-legend','aria-label':'Node types'});
    Object.keys(nodeTypes).forEach(function(kind) {
      var type=nodeTypes[kind];
      legend.appendChild(element('span',{class:type.style,text:number.format(network.counts[kind])+' '+type.plural}));
    });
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
      text:'Drag the graph to pan, or drag a node around the ring. Use the slider or pinch to zoom. Thicker lines mean more units bought.'}));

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
        button.appendChild(element('span',{class:nodeTypes[row.node.kind].style,text:row.node.name}));
        button.appendChild(element('small',{text:row.units === undefined ? row.node.kind : row.node.kind+' · '+number.format(row.units)+' units'}));
        button.addEventListener('click',function(event) {
          select(row.node);
          if(event.detail === 0) search.focus();
        });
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
      if(event.key === 'Enter' && !event.isComposing && search.value.trim() && list.firstElementChild) {
        event.preventDefault();
        list.firstElementChild.click();
      }
    });
    sidebar.addEventListener('keydown',function(event) {
      if(event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      var forward=event.key === 'ArrowDown';
      var target=event.target;
      var next;
      if(target === search) next=forward ? list.firstElementChild : list.lastElementChild;
      else if(target.parentElement === list) next=(forward ? target.nextElementSibling : target.previousElementSibling) || search;
      if(!next) return;
      event.preventDefault();
      next.focus();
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
      if(screen.isConnected && !chart.isDisposed() && width && height && (width !== chart.getWidth() || height !== chart.getHeight())) chart.resize();
    }) : null;
    function cleanup() {
      if(observer) observer.disconnect();
      chart.dispose();
    }
    try {
      chart.setOption(options(network,colors,Math.min(chart.getWidth(),chart.getHeight())));
      if(observer) observer.observe(plot);
      displayZoom();
      updateConnections();
    } catch(error) {
      cleanup();
      throw error;
    }
    return cleanup;
  }

  function mount(container, config) {
    var element=config.element;
    var screen=element('section',{class:'product-graph-screen','aria-labelledby':'ProductGraphTitle'});
    var header=element('header',{class:'product-graph-header'});
    var title=element('div');
    var dates=element('p',{class:'product-graph-dates'});
    title.append(element('h1',{id:'ProductGraphTitle',text:'Product graph'}),dates);
    var controls=element('div',{class:'product-graph-periods',role:'group','aria-label':'Date range'});
    var content=element('div');
    var status=element('p',{class:'sales-chart-status',role:'status'});
    var requestPrefix='graph-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    var sequence=0;
    var active=null;
    var timer;
    var cleanup;
    var periodButtons=new Map();

    function showStatus(message) {
      status.textContent=message;
      content.replaceChildren(status);
    }

    function dispose() {
      window.clearTimeout(timer);
      active=null;
      if(cleanup) { cleanup(); cleanup=null; }
    }

    function fail(request, message) {
      if(active !== request) return;
      dispose();
      showStatus(message);
    }

    function load(period) {
      if(active && active.pending && period === active.period) return;
      dispose();
      var request={id:requestPrefix+'-'+(++sequence),period:period,pending:true};
      active=request;
      periodButtons.forEach(function(button,key) { button.setAttribute('aria-pressed',String(key === period)); });
      dates.textContent='';
      showStatus('Loading graph…');
      timer=window.setTimeout(function() { fail(request,'The graph did not load. Tap a date range to try again.'); },15000);
      window.fetch('post.php',{method:'POST',body:new URLSearchParams({
        topic:'session/'+config.session+'/product_graph',msg:JSON.stringify({request:request.id,period:period}),
      })}).then(function(response) {
        if(!response.ok) throw new Error('Graph request failed');
        return response.json();
      }).then(function(result) {
        if(result.done !== 1) throw new Error('Graph request rejected');
      }).catch(function() {
        if(request.pending) fail(request,'The graph could not be loaded. Tap a date range to try again.');
      });
    }

    function receive(report) {
      var request=active;
      if(!request || !request.pending || request.id !== report.request || request.period !== report.period) return;
      request.pending=false;
      window.clearTimeout(timer);
      dates.textContent=report.from+' to '+report.through;
      if(!Array.isArray(report.links) || !report.links.length) {
        showStatus(Array.isArray(report.links) ? 'No completed purchases in this date range.' : 'Purchase history is unavailable.');
        return;
      }
      window.HackBankSalesChart.loadLibrary().then(function(engine) {
        if(active === request) cleanup=render(screen,content,report.links,new Set(config.getMembers()),engine,element);
      }).catch(function(error) {
        console.error('Product graph failed',error);
        fail(request,'Could not display the product graph. Tap a date range to try again.');
      });
    }

    periods.forEach(function(period) {
      var button=element('button',{type:'button',class:'sales-chart-control',text:period[1]});
      button.addEventListener('click',function() { load(period[0]); });
      controls.appendChild(button);
      periodButtons.set(period[0],button);
    });
    header.append(title,controls);
    screen.append(header,content);
    container.appendChild(screen);
    load('90d');
    return {receive:receive,dispose:dispose};
  }

  window.HackBankProductGraph={mount:mount};
})(window);
