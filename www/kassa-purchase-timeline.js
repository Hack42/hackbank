(function(window) {
  var pageSize=12;
  var dayMs=86400000;
  var dates=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  var quantity=new Intl.NumberFormat();

  function dayStamp(date) {
    return Date.parse(date+'T00:00:00Z');
  }

  function quarterBands(start,end,colors) {
    var date=new Date(start);
    var year=date.getUTCFullYear();
    var month=Math.floor(date.getUTCMonth()/3)*3;
    var bands=[];
    for(var cursor=start; cursor<end; month+=3) {
      var next=Math.min(end,Date.UTC(year,month+3,1));
      var quarter=new Date(Date.UTC(year,month,1));
      bands.push([{
        xAxis:cursor,
        name:'Q'+(quarter.getUTCMonth()/3+1)+' '+quarter.getUTCFullYear(),
        label:{show:next-cursor>=21*dayMs},
        itemStyle:{color:bands.length%2 ? colors.background : colors.panel},
      },{xAxis:next}]);
      cursor=next;
    }
    return bands;
  }

  function render(content, reply, engine, element) {
    var rows=reply.rows;
    var start=dayStamp(reply.from);
    var end=dayStamp(reply.through);
    var style=window.getComputedStyle(content);
    var colors={};
    ['background','panel','ink','muted','line','units','selection'].forEach(function(name) {
      colors[name]=style.getPropertyValue('--chart-'+name).trim();
    });
    var caption=element('p',{class:'sales-chart-hint',text:reply.from+' to '+reply.through+' · Most recently bought products first.'});
    var plot=element('div',{class:'purchase-timeline-plot',role:'img','aria-label':'Units purchased by product and day over the past year'});
    plot.style.height=Math.max(260,142+Math.min(rows.length,pageSize)*32)+'px';
    var hint=element('p',{class:'sales-chart-hint',text:'Each dot totals one day. Tap a dot for its date and quantity. Drag the date handles to zoom.'});
    content.replaceChildren(caption,plot,hint);

    var chart=engine.init(plot,null,{renderer:'canvas',useCoarsePointer:true,pointerSize:24,
      devicePixelRatio:Math.min(window.devicePixelRatio || 1,2)});
    var observer;
    var page=0;
    var previous=element('button',{type:'button',class:'sales-chart-control',text:'Previous products'});
    var next=element('button',{type:'button',class:'sales-chart-control',text:'Next products'});
    var position=element('span',{role:'status'});
    if(rows.length>pageSize) {
      var controls=element('div',{class:'purchase-timeline-controls','aria-label':'Product pages',role:'group'});
      controls.append(previous,position,next);
      content.appendChild(controls);
    }

    function labelWidth() {
      return Math.max(62,Math.min(225,plot.clientWidth*0.29-12));
    }

    function pageData() {
      var first=page*pageSize;
      var visible=rows.slice(first,first+pageSize);
      var names=visible.map(function(row) { return row.product; });
      previous.disabled=first===0;
      next.disabled=first+visible.length>=rows.length;
      position.textContent=(first+1)+'–'+(first+visible.length)+' of '+rows.length+' products';
      return {yAxis:{data:names},series:[{id:'purchases',
        data:visible.flatMap(function(row) {
          return row.days.map(function(day) { return [dayStamp(day[0]),row.product,day[1]]; });
        }),
        markLine:{data:names.map(function(product) { return {yAxis:product}; })},
      }]};
    }

    function movePage(offset) {
      page+=offset;
      chart.setOption(pageData());
    }

    function cleanup() {
      if(observer) observer.disconnect();
      chart.dispose();
    }

    try {
      var options=pageData();
      Object.assign(options,{
        useUTC:true,animation:false,backgroundColor:colors.background,textStyle:{color:colors.ink},
        grid:{left:labelWidth()+14,right:24,top:32,bottom:87},
        xAxis:{type:'time',min:start,max:end,splitNumber:6,axisLabel:{hideOverlap:true,color:colors.muted,
          formatter:function(value) { return dates.format(value); }},axisLine:{lineStyle:{color:colors.line}},splitLine:{show:false}},
        dataZoom:[{type:'slider',xAxisIndex:0,height:40,bottom:12,handleSize:'100%',brushSelect:false,
          handleIcon:'path://M4 0h8q4 0 4 4v24q0 4-4 4H4q-4 0-4-4V4q0-4 4-4Z',
          textStyle:{color:colors.ink},borderColor:colors.line,backgroundColor:colors.background,
          fillerColor:colors.selection,handleStyle:{color:colors.units},showDetail:false}],
        tooltip:{trigger:'item',triggerOn:'mousemove|click',renderMode:'richText',confine:true,
          backgroundColor:colors.background,borderColor:colors.line,textStyle:{color:colors.ink},
          formatter:function(point) {
            return point.value[1]+'\n'+new Date(point.value[0]).toISOString().slice(0,10)+' · '+quantity.format(point.value[2])+' units';
          }},
      });
      Object.assign(options.yAxis,{type:'category',inverse:true,axisLine:{show:false},axisTick:{show:false},
        axisLabel:{interval:0,color:colors.ink,width:labelWidth(),overflow:'truncate'}});
      var series=options.series[0];
      Object.assign(series.markLine,{silent:true,z:2,symbol:'none',label:{show:false},lineStyle:{type:'solid',color:colors.line}});
      Object.assign(series,{type:'scatter',z:3,dimensions:['day','product','units'],encode:{x:'day',y:'product'},
        symbolSize:function(point) { return Math.min(16,8+Math.sqrt(point[2])*2); },
        itemStyle:{color:colors.units,opacity:1},
        label:{show:true,position:'top',distance:2,color:colors.ink,fontSize:12,
          formatter:function(point) { return quantity.format(point.value[2]); }},
        labelLayout:{hideOverlap:true},emphasis:{scale:true,label:{show:true}},
        markArea:{silent:true,label:{position:'top',color:colors.muted,fontSize:12,
          formatter:function(band) { return plot.clientWidth<540 ? band.name.slice(0,2)+'’'+band.name.slice(-2) : band.name; }},
          itemStyle:{opacity:.65},
          data:quarterBands(start,end,colors)},
      });
      chart.setOption(options);
      if(window.ResizeObserver) {
        observer=new window.ResizeObserver(function() {
          var width=plot.clientWidth;
          var height=plot.clientHeight;
          if(chart.isDisposed() || !width || !height || (width===chart.getWidth() && height===chart.getHeight())) return;
          chart.resize();
          chart.setOption({grid:{left:labelWidth()+14},yAxis:{axisLabel:{width:labelWidth()}}});
        });
        observer.observe(plot);
      }
      previous.addEventListener('click',function() { movePage(-1); });
      next.addEventListener('click',function() { movePage(1); });
    } catch(error) {
      cleanup();
      throw error;
    }
    return cleanup;
  }

  function mount(parent,config) {
    var element=config.element;
    var section=element('section',{class:'purchase-timeline','aria-labelledby':'PurchaseTimelineTitle'});
    var content=element('div',{class:'purchase-timeline-content'});
    section.append(element('h2',{id:'PurchaseTimelineTitle',text:'Purchase timeline'}),content);
    parent.appendChild(section);
    var prefix='timeline-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    var sequence=0;
    var active;
    var timer;
    var cleanup;

    function status(text,retry) {
      content.replaceChildren(element('p',{class:'sales-chart-status',role:'status',text:text}));
      if(retry) {
        var button=element('button',{type:'button',class:'sales-chart-control',text:'Try again'});
        button.addEventListener('click',load);
        content.appendChild(button);
      }
    }

    function dispose() {
      active=null;
      window.clearTimeout(timer);
      if(cleanup) { cleanup(); cleanup=null; }
      content.replaceChildren();
    }

    function current(request) {
      return active===request && section.isConnected;
    }

    function fail(request,text) {
      if(!current(request)) return;
      dispose();
      status(text,true);
    }

    function load() {
      var request={id:prefix+'-'+(++sequence),pending:true};
      active=request;
      status('Loading purchase timeline…');
      timer=window.setTimeout(function() { fail(request,'The purchase timeline has not responded.'); },15000);
      window.fetch('post.php',{method:'POST',body:new URLSearchParams({
        topic:'session/'+config.session+'/purchase_timeline',msg:JSON.stringify({request:request.id,user:config.user}),
      })}).then(function(response) {
        if(!response.ok) throw new Error('Timeline request failed');
        return response.json();
      }).then(function(reply) {
        if(reply.done!==1) throw new Error('Timeline request rejected');
      }).catch(function() {
        if(request.pending) fail(request,'Could not load the purchase timeline.');
      });
    }

    function receive(reply) {
      var request=active;
      if(!request || !request.pending || request.id!==reply.request || !current(request)) return;
      request.pending=false;
      window.clearTimeout(timer);
      if(!Array.isArray(reply.rows) || !reply.rows.length) {
        status(reply.rows ? 'No completed purchases in the past year.' : 'Purchase history is unavailable.',!reply.rows);
        return;
      }
      window.HackBankSalesChart.loadLibrary().then(function(engine) {
        if(current(request)) cleanup=render(content,reply,engine,element);
      }).catch(function(error) {
        console.error('Purchase timeline failed',error);
        fail(request,'Could not display the purchase timeline.');
      });
    }

    load();
    return {receive:receive,dispose:dispose};
  }

  window.HackBankPurchaseTimeline={mount:mount};
})(window);
